"""Configuration loader for Hyperman Daemon (~/.hyperman/config.toml + .env)."""

from __future__ import annotations

import os
import secrets
import sys
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from dotenv import load_dotenv


def _default_web_dist_dir() -> Path:
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        # macOS .app layout: Hyperman.app/Contents/MacOS/hyperman-daemon
        #                 -> Hyperman.app/Contents/Resources/web-dist
        mac_res = exe_dir.parent / "Resources" / "web-dist"
        if mac_res.exists():
            return mac_res
        return exe_dir / "web-dist"
    # Dev layout: services/daemon/app/config.py -> repo root -> apps/web/dist
    return Path(__file__).resolve().parents[3] / "apps" / "web" / "dist"


@dataclass
class Settings:
    version: str = "0.3.0"
    host: str = "0.0.0.0"
    port: int = 18790
    hyperman_home: Path = field(default_factory=lambda: Path.home() / ".hyperman")
    db_path: Path = field(init=False)
    auth_token_path: Path = field(init=False)
    backups_dir: Path = field(init=False)
    logs_dir: Path = field(init=False)
    config_toml_path: Path = field(init=False)
    llm_secrets_path: Path = field(init=False)
    web_dist_dir: Path = field(default_factory=_default_web_dist_dir)

    auth_token: str = ""
    obsidian_vault_path: str = ""
    obsidian_managed_prefix: str = "Hyperman"
    bark_url: str = ""
    tailscale_base_url: str = ""
    cors_origins: str = ""
    ui_locale: str = "zh-CN"
    ui_theme: str = "default"
    workspace_preset: str = "all"
    hidden_modules: list[str] = field(default_factory=list)
    backup_cron_hour: int = 23
    backup_cron_minute: int = 30
    backup_git_enabled: bool = False
    telemetry_enabled: bool = True
    telemetry_url: str = "https://hyperman.space/api/ping"
    ai_api_base: str = ""
    ai_api_key: str = ""
    ai_model: str = "gpt-4o-mini"

    def __post_init__(self) -> None:
        self.hyperman_home.mkdir(parents=True, exist_ok=True)
        if os.name != "nt":
            try:
                os.chmod(self.hyperman_home, 0o700)
            except OSError:
                pass
        self.db_path = self.hyperman_home / "hyperman.db"
        self.auth_token_path = self.hyperman_home / "auth.token"
        self.backups_dir = self.hyperman_home / "backups"
        self.logs_dir = self.hyperman_home / "logs"
        self.config_toml_path = self.hyperman_home / "config.toml"
        self.llm_secrets_path = self.hyperman_home / "llm_secrets.json"
        self.backups_dir.mkdir(parents=True, exist_ok=True)
        self.logs_dir.mkdir(parents=True, exist_ok=True)

        if not self.auth_token:
            self.auth_token = self._load_or_create_token()

    def _load_or_create_token(self) -> str:
        env_token = os.getenv("HYPERMAN_AUTH_TOKEN", "").strip()
        if env_token:
            return env_token
        if self.auth_token_path.exists():
            token = self.auth_token_path.read_text(encoding="utf-8").strip()
            if token:
                return token
        token = f"hm_{secrets.token_urlsafe(32)}"
        from app.core.url_guard import write_secret_file

        write_secret_file(self.auth_token_path, token + "\n")
        return token


def _load_toml(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        with path.open("rb") as fh:
            return tomllib.load(fh)
    except Exception:
        return {}


def load_settings() -> Settings:
    load_dotenv(override=False)

    home_raw = os.getenv("HYPERMAN_HOME")
    hyperman_home = Path(home_raw).expanduser() if home_raw else Path.home() / ".hyperman"
    hyperman_home.mkdir(parents=True, exist_ok=True)

    # Also load ~/.hyperman/.env if present
    local_env = hyperman_home / ".env"
    if local_env.exists():
        load_dotenv(local_env, override=False)

    toml_data = _load_toml(hyperman_home / "config.toml")

    def pick(env_key: str, toml_key: str, default: Any) -> Any:
        val = os.getenv(env_key)
        if val is not None and val != "":
            return val
        return toml_data.get(toml_key, default)

    web_dist_raw = os.getenv("HYPERMAN_WEB_DIST_DIR")
    web_dist_dir = Path(web_dist_raw).expanduser() if web_dist_raw else _default_web_dist_dir()

    return Settings(
        host=str(pick("HYPERMAN_HOST", "host", "0.0.0.0")),
        port=int(pick("HYPERMAN_PORT", "port", 18790)),
        hyperman_home=hyperman_home,
        web_dist_dir=web_dist_dir,
        obsidian_vault_path=str(pick("OBSIDIAN_VAULT_PATH", "obsidian_vault_path", "")),
        obsidian_managed_prefix=str(
            pick("OBSIDIAN_MANAGED_PREFIX", "obsidian_managed_prefix", "Hyperman")
        ),
        bark_url=str(pick("HYPERMAN_BARK_URL", "bark_url", "")),
        tailscale_base_url=str(pick("HYPERMAN_TAILSCALE_BASE_URL", "tailscale_base_url", "")),
        cors_origins=str(pick("HYPERMAN_CORS_ORIGINS", "cors_origins", "")),
        backup_cron_hour=int(pick("HYPERMAN_BACKUP_HOUR", "backup_cron_hour", 23)),
        backup_cron_minute=int(pick("HYPERMAN_BACKUP_MINUTE", "backup_cron_minute", 30)),
        backup_git_enabled=str(
            pick("HYPERMAN_BACKUP_GIT_ENABLED", "backup_git_enabled", "false")
        ).lower()
        in {"1", "true", "yes"},
        ai_api_base=str(pick("HYPERMAN_AI_API_BASE", "ai_api_base", "")),
        ai_api_key=str(pick("HYPERMAN_AI_API_KEY", "ai_api_key", "")),
        ai_model=str(pick("HYPERMAN_AI_MODEL", "ai_model", "gpt-4o-mini")),
    )


settings = load_settings()
