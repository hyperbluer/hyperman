use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, OnceLock,
    },
    time::Duration,
};
use tauri::{AppHandle, Manager};

pub const DEFAULT_LOCAL_PORT: u16 = 18790;
#[cfg(target_os = "macos")]
const LAUNCHD_LABEL: &str = "com.hyperman.daemon";

pub fn normalize_local_port(port: u16) -> u16 {
    if port >= 1024 {
        port
    } else {
        DEFAULT_LOCAL_PORT
    }
}

pub fn local_daemon_url(port: u16) -> String {
    format!("http://127.0.0.1:{}", normalize_local_port(port))
}

fn is_port_available(port: u16) -> bool {
    std::net::TcpListener::bind(("0.0.0.0", port)).is_ok()
        && std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
}

fn find_available_port(start: u16) -> Option<u16> {
    let base = normalize_local_port(start);
    for offset in 0..=30u16 {
        if let Some(candidate) = base.checked_add(offset) {
            if candidate >= 1024 && is_port_available(candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

static SIDECAR_LAUNCH_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
static STALE_DAEMON_RESTARTED: AtomicBool = AtomicBool::new(false);

fn sidecar_launch_lock() -> &'static tokio::sync::Mutex<()> {
    SIDECAR_LAUNCH_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn parse_semver_tuple(raw: &str) -> Option<(u32, u32, u32)> {
    let clean = raw.trim().trim_start_matches(['v', 'V']);
    let core = clean.split('-').next().unwrap_or(clean);
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    Some((major, minor, patch))
}

fn is_version_older(running: &str, expected: &str) -> bool {
    match (parse_semver_tuple(running), parse_semver_tuple(expected)) {
        (Some(r), Some(e)) => r < e,
        _ => false,
    }
}

async fn fetch_url_health_version(base_url: &str) -> Option<String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .no_proxy()
        .build()
        .ok()?;
    let url = format!("{}/api/v1/health", base_url.trim_end_matches('/'));
    let resp = client.get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let val = resp.json::<serde_json::Value>().await.ok()?;
    val.get("version").and_then(|v| v.as_str()).map(String::from)
}

async fn restart_stale_local_daemon(app: &AppHandle, target_url: &str) -> bool {
    stop_managed_sidecar(app);

    #[cfg(target_os = "macos")]
    {
        let plist_path = launchd_plist_path();
        if plist_path.is_file() {
            let uid = current_uid();
            let gui_domain = format!("gui/{uid}");
            let plist_str = plist_path.display().to_string();
            let _ = Command::new("/bin/launchctl")
                .args(["bootout", &gui_domain, &plist_str])
                .output();
            let _ = Command::new("/usr/bin/pkill")
                .args(["-f", "Hyperman.app/Contents/MacOS/hyperman-daemon"])
                .output();
            tokio::time::sleep(Duration::from_millis(450)).await;
            let _ = Command::new("/bin/launchctl")
                .args(["bootstrap", &gui_domain, &plist_str])
                .output();
            for _ in 0..25 {
                if is_url_healthy(target_url).await {
                    return true;
                }
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
            return is_url_healthy(target_url).await;
        }

        // Non-launchd orphan sidecar from older app version
        let _ = Command::new("/usr/bin/pkill")
            .args(["-f", "Hyperman.app/Contents/MacOS/hyperman-daemon"])
            .output();
        for _ in 0..10 {
            if !is_url_healthy(target_url).await {
                break;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        return false;
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill")
            .args(["/F", "/IM", "hyperman-daemon.exe"])
            .creation_flags(0x08000000)
            .output();
        for _ in 0..10 {
            if !is_url_healthy(target_url).await {
                break;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        return false;
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = target_url;
        false
    }
}

#[cfg(target_os = "macos")]
fn escape_xml(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[derive(Default)]
pub struct SidecarState(pub Mutex<Option<Child>>);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DesktopConfig {
    #[serde(default = "default_mode")]
    pub mode: String, // "local" | "remote"
    #[serde(default = "default_local_port")]
    pub local_port: u16,
    #[serde(default)]
    pub remote_url: String,
    #[serde(default)]
    pub remote_token: String,
}

fn default_mode() -> String {
    "local".to_string()
}

fn default_local_port() -> u16 {
    DEFAULT_LOCAL_PORT
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            mode: default_mode(),
            local_port: default_local_port(),
            remote_url: String::new(),
            remote_token: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DesktopConnectionStatus {
    pub mode: String,
    pub local_port: u16,
    pub remote_url: String,
    pub remote_token: String,
    pub active_base_url: String,
    pub sidecar_available: bool,
    pub sidecar_path: Option<String>,
    pub launchd_installed: bool,
    pub daemon_running: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ServerTestResult {
    pub ok: bool,
    pub health_ok: bool,
    pub auth_ok: bool,
    pub version: Option<String>,
    pub detail: String,
}

pub fn hyperman_home() -> PathBuf {
    if let Ok(raw) = std::env::var("HYPERMAN_HOME") {
        if !raw.trim().is_empty() {
            return PathBuf::from(raw);
        }
    }
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".hyperman")
}

fn desktop_config_path() -> PathBuf {
    hyperman_home().join("desktop_config.json")
}

pub fn load_desktop_config() -> DesktopConfig {
    let path = desktop_config_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut cfg) = serde_json::from_str::<DesktopConfig>(&raw) {
            if cfg.mode != "remote" {
                cfg.mode = "local".to_string();
            }
            cfg.local_port = normalize_local_port(cfg.local_port);
            cfg.remote_url = cfg.remote_url.trim().trim_end_matches('/').to_string();
            cfg.remote_token = cfg.remote_token.trim().to_string();
            return cfg;
        }
    }
    DesktopConfig::default()
}

pub fn save_desktop_config(cfg: &DesktopConfig) -> Result<(), String> {
    let home = hyperman_home();
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let path = desktop_config_path();
    let payload = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&path, payload).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

pub fn active_base_url(cfg: &DesktopConfig) -> String {
    if cfg.mode == "remote" && !cfg.remote_url.trim().is_empty() {
        cfg.remote_url.trim().trim_end_matches('/').to_string()
    } else {
        local_daemon_url(cfg.local_port)
    }
}

pub fn read_auth_token() -> Result<String, String> {
    let cfg = load_desktop_config();
    if cfg.mode == "remote" && !cfg.remote_token.is_empty() {
        return Ok(cfg.remote_token);
    }
    let token_path = hyperman_home().join("auth.token");
    fs::read_to_string(&token_path)
        .map(|s| s.trim().to_string())
        .map_err(|e| format!("Failed to read {}: {}", token_path.display(), e))
}

pub fn find_sidecar_binary() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            #[cfg(target_os = "windows")]
            let candidates: &[&str] = &[
                "hyperman-daemon.exe",
                "hyperman-daemon-x86_64-pc-windows-msvc.exe",
                "hyperman-daemon-aarch64-pc-windows-msvc.exe",
            ];
            #[cfg(target_os = "macos")]
            let candidates: &[&str] = if cfg!(target_arch = "aarch64") {
                &["hyperman-daemon", "hyperman-daemon-aarch64-apple-darwin"]
            } else {
                &["hyperman-daemon", "hyperman-daemon-x86_64-apple-darwin"]
            };
            #[cfg(not(any(target_os = "macos", target_os = "windows")))]
            let candidates: &[&str] = if cfg!(target_arch = "aarch64") {
                &["hyperman-daemon", "hyperman-daemon-aarch64-unknown-linux-gnu"]
            } else {
                &["hyperman-daemon", "hyperman-daemon-x86_64-unknown-linux-gnu"]
            };

            for name in candidates {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

pub fn find_bundled_web_dist() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            if let Some(contents_dir) = exe_dir.parent() {
                let mac_res = contents_dir.join("Resources").join("web-dist");
                if mac_res.is_dir() {
                    return Some(mac_res);
                }
            }
            let flat_res = exe_dir.join("resources").join("web-dist");
            if flat_res.is_dir() {
                return Some(flat_res);
            }
            let direct_res = exe_dir.join("web-dist");
            if direct_res.is_dir() {
                return Some(direct_res);
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn launchd_plist_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Library")
        .join("LaunchAgents")
        .join(format!("{LAUNCHD_LABEL}.plist"))
}

#[cfg(target_os = "windows")]
const WINDOWS_RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const WINDOWS_RUN_VALUE: &str = "HypermanDaemon";

#[cfg(target_os = "windows")]
fn windows_autostart_vbs_path() -> PathBuf {
    hyperman_home().join("start-daemon.vbs")
}

pub fn is_launchd_installed() -> bool {
    #[cfg(target_os = "macos")]
    {
        launchd_plist_path().is_file()
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if !windows_autostart_vbs_path().is_file() {
            return false;
        }
        Command::new("reg")
            .args(["query", WINDOWS_RUN_KEY, "/v", WINDOWS_RUN_VALUE])
            .creation_flags(0x08000000)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

pub async fn is_url_healthy(base_url: &str) -> bool {
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
    {
        Ok(c) => c,
        Err(_) => return false,
    };
    let url = format!("{}/api/v1/health", base_url.trim_end_matches('/'));
    match client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => resp
            .text()
            .await
            .map(|body| body.contains("sqlite_status") || body.contains("\"status\""))
            .unwrap_or(false),
        _ => false,
    }
}

pub async fn is_daemon_healthy() -> bool {
    let cfg = load_desktop_config();
    is_url_healthy(&active_base_url(&cfg)).await
}

fn expanded_path_env() -> String {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let current = std::env::var("PATH").unwrap_or_default();

    #[cfg(target_os = "windows")]
    {
        let mut extras: Vec<String> = vec![
            home.join(".local").join("bin").display().to_string(),
            home.join(".cargo").join("bin").display().to_string(),
            home.join(".codebuddy").join("bin").display().to_string(),
            home.join(".opencode").join("bin").display().to_string(),
            home.join(".gemini").join("antigravity").join("bin").display().to_string(),
        ];
        if let Ok(appdata) = std::env::var("APPDATA") {
            extras.push(PathBuf::from(appdata).join("npm").display().to_string());
        }
        if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
            extras.push(
                PathBuf::from(&local_appdata)
                    .join("Programs")
                    .display()
                    .to_string(),
            );
        }
        if current.is_empty() {
            extras.join(";")
        } else {
            format!("{};{current}", extras.join(";"))
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let extras = [
            "/opt/homebrew/bin".to_string(),
            "/usr/local/bin".to_string(),
            "/usr/bin".to_string(),
            "/bin".to_string(),
            home.join(".local/bin").display().to_string(),
            home.join(".cargo/bin").display().to_string(),
            home.join(".codebuddy/bin").display().to_string(),
            home.join(".opencode/bin").display().to_string(),
            home.join(".gemini/antigravity/bin").display().to_string(),
            "/Applications/Codex.app/Contents/Resources".to_string(),
        ];
        if current.is_empty() {
            extras.join(":")
        } else {
            format!("{}:{current}", extras.join(":"))
        }
    }
}

pub fn stop_managed_sidecar(app: &AppHandle) {
    if let Some(state) = app.try_state::<SidecarState>() {
        if let Ok(mut guard) = state.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

pub async fn ensure_local_daemon(app: &AppHandle) -> Result<bool, String> {
    let _launch_guard = sidecar_launch_lock().lock().await;
    let mut cfg = load_desktop_config();
    let mut port = normalize_local_port(cfg.local_port);
    let mut target_url = local_daemon_url(port);

    let mut did_stale_restart = false;
    if is_url_healthy(&target_url).await {
        let app_ver = env!("CARGO_PKG_VERSION");
        if !STALE_DAEMON_RESTARTED.load(Ordering::SeqCst) {
            if let Some(running_ver) = fetch_url_health_version(&target_url).await {
                if is_version_older(&running_ver, app_ver) {
                    STALE_DAEMON_RESTARTED.store(true, Ordering::SeqCst);
                    did_stale_restart = true;
                    let restarted = restart_stale_local_daemon(app, &target_url).await;
                    if restarted {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.eval("window.location.reload()");
                        }
                        return Ok(true);
                    }
                }
            }
        }
        if is_url_healthy(&target_url).await {
            return Ok(true);
        }
    }

    let sidecar = match find_sidecar_binary() {
        Some(p) => p,
        None => return Ok(false),
    };

    // Spawn only if we don't already have a live child
    let should_spawn = {
        if let Some(state) = app.try_state::<SidecarState>() {
            if let Ok(mut guard) = state.0.lock() {
                match guard.as_mut() {
                    Some(child) => match child.try_wait() {
                        Ok(None) => false, // still starting
                        _ => {
                            *guard = None;
                            true
                        }
                    },
                    None => true,
                }
            } else {
                false
            }
        } else {
            false
        }
    };

    if should_spawn {
        // If configured port is occupied by another non-Hyperman service, auto-fallback & persist
        if !is_port_available(port) {
            if let Some(fallback_port) = find_available_port(port.saturating_add(1)) {
                port = fallback_port;
                target_url = local_daemon_url(port);
                cfg.local_port = port;
                let _ = save_desktop_config(&cfg);
            } else {
                return Err(format!(
                    "端口 {port} 已被其他程序占用，且自动顺延探测空闲端口失败，请在设置中手动指定空闲端口"
                ));
            }
        }

        let home = hyperman_home();
        let logs_dir = home.join("logs");
        let _ = fs::create_dir_all(&logs_dir);
        let log_path = logs_dir.join("sidecar.log");

        let mut cmd = Command::new(&sidecar);
        cmd.env("HYPERMAN_HOME", &home)
            .env("HYPERMAN_HOST", "0.0.0.0")
            .env("HYPERMAN_PORT", port.to_string())
            .env("PATH", expanded_path_env())
            .stdin(Stdio::null());

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }

        if let Some(web_dist) = find_bundled_web_dist() {
            cmd.env("HYPERMAN_WEB_DIST_DIR", web_dist);
        }

        if let Ok(log_file) = OpenOptions::new().create(true).append(true).open(&log_path) {
            if let Ok(err_file) = log_file.try_clone() {
                cmd.stdout(Stdio::from(log_file))
                    .stderr(Stdio::from(err_file));
            }
        }

        let child = cmd
            .spawn()
            .map_err(|e| format!("Failed to launch embedded daemon {}: {}", sidecar.display(), e))?;

        if let Some(state) = app.try_state::<SidecarState>() {
            if let Ok(mut guard) = state.0.lock() {
                *guard = Some(child);
            }
        }
    }

    // Wait up to 14s for embedded Python sidecar cold start (fail fast if process exited early)
    for _ in 0..40 {
        if is_url_healthy(&target_url).await {
            if did_stale_restart {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.eval("window.location.reload()");
                }
            }
            return Ok(true);
        }
        if let Some(state) = app.try_state::<SidecarState>() {
            if let Ok(mut guard) = state.0.lock() {
                if let Some(child) = guard.as_mut() {
                    if let Ok(Some(status)) = child.try_wait() {
                        *guard = None;
                        return Err(format!(
                            "Embedded daemon exited prematurely ({status}). Check ~/.hyperman/logs/sidecar.log"
                        ));
                    }
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(350)).await;
    }

    Ok(is_url_healthy(&target_url).await)
}

pub async fn get_connection_status() -> DesktopConnectionStatus {
    let cfg = load_desktop_config();
    let base = active_base_url(&cfg);
    let sidecar = find_sidecar_binary();
    let running = is_url_healthy(&base).await;
    DesktopConnectionStatus {
        mode: cfg.mode,
        local_port: normalize_local_port(cfg.local_port),
        remote_url: cfg.remote_url,
        remote_token: cfg.remote_token,
        active_base_url: base,
        sidecar_available: sidecar.is_some(),
        sidecar_path: sidecar.map(|p| p.display().to_string()),
        launchd_installed: is_launchd_installed(),
        daemon_running: running,
    }
}

pub async fn test_server_connection(server_url: &str, token: &str) -> ServerTestResult {
    let base = server_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return ServerTestResult {
            ok: false,
            health_ok: false,
            auth_ok: false,
            version: None,
            detail: "服务器地址不能为空".to_string(),
        };
    }

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return ServerTestResult {
                ok: false,
                health_ok: false,
                auth_ok: false,
                version: None,
                detail: e.to_string(),
            }
        }
    };

    let health_resp = match client.get(format!("{base}/api/v1/health")).send().await {
        Ok(r) => r,
        Err(e) => {
            return ServerTestResult {
                ok: false,
                health_ok: false,
                auth_ok: false,
                version: None,
                detail: format!("无法连接服务器: {e}"),
            }
        }
    };

    if !health_resp.status().is_success() {
        return ServerTestResult {
            ok: false,
            health_ok: false,
            auth_ok: false,
            version: None,
            detail: format!("健康检查失败: HTTP {}", health_resp.status()),
        };
    }

    let version = health_resp
        .json::<serde_json::Value>()
        .await
        .ok()
        .and_then(|v| v.get("version").and_then(|x| x.as_str()).map(String::from));

    if token.trim().is_empty() {
        return ServerTestResult {
            ok: false,
            health_ok: true,
            auth_ok: false,
            version,
            detail: "服务器可达，但尚未填写鉴权 Token".to_string(),
        };
    }

    match client
        .get(format!("{base}/api/v1/settings"))
        .bearer_auth(token.trim())
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => ServerTestResult {
            ok: true,
            health_ok: true,
            auth_ok: true,
            version,
            detail: "服务器连通且 Token 鉴权通过".to_string(),
        },
        Ok(r) => ServerTestResult {
            ok: false,
            health_ok: true,
            auth_ok: false,
            version,
            detail: format!("服务器可达，但 Token 校验失败 (HTTP {})", r.status()),
        },
        Err(e) => ServerTestResult {
            ok: false,
            health_ok: true,
            auth_ok: false,
            version,
            detail: format!("鉴权请求异常: {e}"),
        },
    }
}

#[cfg(target_os = "macos")]
fn current_uid() -> String {
    Command::new("id")
        .arg("-u")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "501".to_string())
}

pub async fn set_launchd_autostart(app: &AppHandle, enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let vbs_path = windows_autostart_vbs_path();

        if !enabled {
            let _ = Command::new("reg")
                .args(["delete", WINDOWS_RUN_KEY, "/v", WINDOWS_RUN_VALUE, "/f"])
                .creation_flags(0x08000000)
                .output();
            if vbs_path.exists() {
                let _ = fs::remove_file(&vbs_path);
            }
            return Ok(false);
        }

        let sidecar = find_sidecar_binary().ok_or_else(|| {
            "当前构建未包含内嵌 hyperman-daemon.exe，请通过正式 Windows 安装包安装后开启"
                .to_string()
        })?;
        let home = hyperman_home();
        fs::create_dir_all(&home).map_err(|e| e.to_string())?;

        let web_dist_line = find_bundled_web_dist()
            .map(|p| {
                let escaped = p.display().to_string().replace('"', "\"\"");
                format!("env(\"HYPERMAN_WEB_DIST_DIR\") = \"{escaped}\"\r\n")
            })
            .unwrap_or_default();

        let cfg = load_desktop_config();
        let port = normalize_local_port(cfg.local_port);
        let sidecar_escaped = sidecar.display().to_string().replace('"', "\"\"");
        let home_escaped = home.display().to_string().replace('"', "\"\"");
        let vbs_content = format!(
            "Set sh = CreateObject(\"WScript.Shell\")\r\n\
             Set env = sh.Environment(\"PROCESS\")\r\n\
             env(\"HYPERMAN_HOME\") = \"{home_escaped}\"\r\n\
             env(\"HYPERMAN_HOST\") = \"0.0.0.0\"\r\n\
             env(\"HYPERMAN_PORT\") = \"{port}\"\r\n\
             {web_dist_line}\
             sh.Run \"\"\"{sidecar_escaped}\"\"\", 0, False\r\n"
        );
        fs::write(&vbs_path, vbs_content).map_err(|e| e.to_string())?;

        let reg_cmd = format!("wscript.exe //B //NoLogo \"{}\"", vbs_path.display());
        let out = Command::new("reg")
            .args([
                "add",
                WINDOWS_RUN_KEY,
                "/v",
                WINDOWS_RUN_VALUE,
                "/t",
                "REG_SZ",
                "/d",
                &reg_cmd,
                "/f",
            ])
            .creation_flags(0x08000000)
            .output()
            .map_err(|e| e.to_string())?;

        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!("Windows 注册表开机自启写入失败: {}", stderr.trim()));
        }

        // Ensure daemon is running immediately
        let _ = ensure_local_daemon(app).await;
        return Ok(true);
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (app, enabled);
        return Err("当前操作系统暂不支持一键注册开机自启，请使用 systemd 或 Docker".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        let plist_path = launchd_plist_path();
        let uid = current_uid();
        let gui_domain = format!("gui/{uid}");

        if !enabled {
            let _ = Command::new("launchctl")
                .args(["bootout", &gui_domain, &plist_path.display().to_string()])
                .output();
            if plist_path.exists() {
                fs::remove_file(&plist_path).map_err(|e| e.to_string())?;
            }
            return Ok(false);
        }

        let sidecar = find_sidecar_binary()
            .ok_or_else(|| "当前构建未包含内嵌 hyperman-daemon，请通过正式 DMG 安装后开启".to_string())?;

        let cfg = load_desktop_config();
        let port = normalize_local_port(cfg.local_port);
        let target_url = local_daemon_url(port);

        // Stop app-owned child sidecar first so launchd can cleanly own the configured port
        stop_managed_sidecar(app);

        let home = hyperman_home();
        let logs_dir = home.join("logs");
        fs::create_dir_all(&logs_dir).map_err(|e| e.to_string())?;
        if let Some(parent) = plist_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }

        let web_dist_env = find_bundled_web_dist()
            .map(|p| {
                format!(
                    "    <key>HYPERMAN_WEB_DIST_DIR</key>\n    <string>{}</string>\n",
                    escape_xml(&p.display().to_string())
                )
            })
            .unwrap_or_default();

        let plist_xml = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{sidecar}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HYPERMAN_HOME</key>
    <string>{home}</string>
    <key>HYPERMAN_HOST</key>
    <string>0.0.0.0</string>
    <key>HYPERMAN_PORT</key>
    <string>{port}</string>
{web_dist_env}    <key>PATH</key>
    <string>{path_env}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>{stdout_log}</string>
  <key>StandardErrorPath</key>
  <string>{stderr_log}</string>
</dict>
</plist>
"#,
            sidecar = escape_xml(&sidecar.display().to_string()),
            home = escape_xml(&home.display().to_string()),
            web_dist_env = web_dist_env,
            path_env = escape_xml(&expanded_path_env()),
            stdout_log = escape_xml(&logs_dir.join("daemon.stdout.log").display().to_string()),
            stderr_log = escape_xml(&logs_dir.join("daemon.stderr.log").display().to_string()),
        );

        fs::write(&plist_path, plist_xml).map_err(|e| e.to_string())?;

        let _ = Command::new("launchctl")
            .args(["bootout", &gui_domain, &plist_path.display().to_string()])
            .output();

        let out = Command::new("launchctl")
            .args(["bootstrap", &gui_domain, &plist_path.display().to_string()])
            .output()
            .map_err(|e| e.to_string())?;

        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!("launchctl bootstrap failed: {}", stderr.trim()));
        }

        for _ in 0..25 {
            if is_url_healthy(&target_url).await {
                break;
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
        Ok(true)
    }
}

pub async fn trigger_backup() -> Result<(), String> {
    let cfg = load_desktop_config();
    let base = active_base_url(&cfg);
    let token = read_auth_token()?;
    let client = reqwest::Client::new();
    client
        .post(format!("{base}/api/v1/backup/run"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn open_logs_folder() {
    let logs_dir = hyperman_home().join("logs");
    let _ = fs::create_dir_all(&logs_dir);
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(&logs_dir).spawn();
    }
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("explorer").arg(&logs_dir).spawn();
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = Command::new("xdg-open").arg(&logs_dir).spawn();
    }
}

pub fn update_tray_tooltip(app: &AppHandle, text: &str) {
    if let Some(tray) = app.tray_by_id("hyperman-tray") {
        let _ = tray.set_tooltip(Some(text));
    }
}

pub fn spawn_startup_daemon_bootstrap(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let cfg = load_desktop_config();
        if cfg.mode == "remote" && !cfg.remote_url.is_empty() {
            let ok = is_url_healthy(&cfg.remote_url).await;
            let tip = if ok {
                format!("Hyperman · 已连接云端 ({})", cfg.remote_url)
            } else {
                format!("Hyperman · 云端不可达 ({})", cfg.remote_url)
            };
            update_tray_tooltip(&app, &tip);
            return;
        }

        update_tray_tooltip(&app, "Hyperman · 正在启动内置引擎...");
        match ensure_local_daemon(&app).await {
            Ok(true) => {
                let fresh = load_desktop_config();
                update_tray_tooltip(
                    &app,
                    &format!("Hyperman · 本机引擎在线 (127.0.0.1:{})", fresh.local_port),
                );
            }
            Ok(false) => {
                update_tray_tooltip(
                    &app,
                    "Hyperman · 未检测到本地守护进程，请运行 make dev-daemon 或检查内嵌引擎",
                );
            }
            Err(err) => {
                update_tray_tooltip(&app, &format!("Hyperman · 引擎启动异常: {err}"));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_prefixes_and_prerelease() {
        assert!(is_version_older("0.2.0", "0.3.0"));
        assert!(is_version_older("v0.2.9", "0.3.0"));
        assert!(is_version_older("0.3.0", "0.3.1"));
        assert!(!is_version_older("0.3.0", "0.3.0"));
        assert!(!is_version_older("0.4.0", "0.3.0"));
    }
}
