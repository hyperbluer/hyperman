"""Bearer Token authentication, health check, settings, pairing, and backup endpoints."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Header, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.ws import event_hub
from app.config import settings
from app.core.backup import (
    MAX_IMPORT_DB_BYTES,
    inspect_vault_git_status,
    list_sqlite_snapshots,
    resolve_snapshot_path,
    restore_sqlite_snapshot,
    run_git_backup,
    run_sqlite_snapshot,
)
from app.core.ids import utc_now_iso
from app.core.obsidian_sync import (
    OBSIDIAN_DOWNLOAD_URL,
    detect_obsidian_installed,
    obsidian_sync,
)
from app.core.update_checker import check_for_updates
from app.db.database import get_db, get_session_factory
from app.db.models import BackupLog, ObsidianDoc, SystemSetting
from app.schemas import (
    BackupLogResponse,
    BackupRestoreResponse,
    BackupSnapshotItem,
    HealthResponse,
    PairingInfoResponse,
    SettingsPayload,
    UiPreferencesPatch,
    UpdateCheckResponse,
)

router = APIRouter(prefix="/api/v1", tags=["system"])

_LOCKED_MODULES = {"today", "chat", "plugins", "llm", "settings", "about"}
_TOGGLEABLE_MODULES = {
    "inbox",
    "todos",
    "reminders",
    "study",
    "agents",
    "investing",
    "business",
    "software",
    "toolbox",
    "costs",
    "obsidian",
}
_VALID_WORKSPACE_PRESETS = {"all", "work", "invest", "family", "dev", "custom"}


def _sanitize_hidden_modules(raw: object) -> list[str]:
    if not isinstance(raw, list):
        return []
    seen: list[str] = []
    for item in raw:
        mod = str(item or "").strip().lower()
        if mod in _TOGGLEABLE_MODULES and mod not in _LOCKED_MODULES and mod not in seen:
            seen.append(mod)
    return seen


def require_auth(
    authorization: str | None = Header(default=None),
) -> str:
    provided = ""
    if authorization and authorization.startswith("Bearer "):
        provided = authorization.removeprefix("Bearer ").strip()

    if not provided:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Authorization: Bearer <TOKEN> header",
        )
    if not secrets.compare_digest(provided, settings.auth_token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid bearer token",
        )
    return provided


def load_runtime_settings_from_db(db: Session) -> None:
    """Hydrate runtime Settings fields from persisted system_settings."""
    rows = db.scalars(select(SystemSetting)).all()
    kv = {r.key: json.loads(r.value) for r in rows}
    if "obsidian_vault_path" in kv and kv["obsidian_vault_path"]:
        settings.obsidian_vault_path = str(kv["obsidian_vault_path"])
    if "obsidian_managed_prefix" in kv and kv["obsidian_managed_prefix"]:
        settings.obsidian_managed_prefix = str(kv["obsidian_managed_prefix"])
    if "bark_url" in kv:
        settings.bark_url = str(kv["bark_url"])
    if "tailscale_base_url" in kv:
        settings.tailscale_base_url = str(kv["tailscale_base_url"])
    if "backup_git_enabled" in kv:
        settings.backup_git_enabled = bool(kv["backup_git_enabled"])
    if "telemetry_enabled" in kv:
        settings.telemetry_enabled = bool(kv["telemetry_enabled"])
    if "ui_locale" in kv and kv["ui_locale"] in {"zh-CN", "en-US", "zh-TW"}:
        settings.ui_locale = str(kv["ui_locale"])
    if "ui_theme" in kv and kv["ui_theme"] in {"default", "light", "scifi", "cozy"}:
        settings.ui_theme = str(kv["ui_theme"])
    if "workspace_preset" in kv and kv["workspace_preset"] in _VALID_WORKSPACE_PRESETS:
        settings.workspace_preset = str(kv["workspace_preset"])
    if "hidden_modules" in kv:
        settings.hidden_modules = _sanitize_hidden_modules(kv["hidden_modules"])


def _upsert_setting(db: Session, key: str, value: object) -> None:
    now = utc_now_iso()
    encoded = json.dumps(value, ensure_ascii=False)
    existing = db.get(SystemSetting, key)
    if existing:
        existing.value = encoded
        existing.updated_at = now
    else:
        db.add(SystemSetting(key=key, value=encoded, updated_at=now))


@router.get("/health", response_model=HealthResponse)
def health_check(db: Session = Depends(get_db)) -> HealthResponse:
    doc_count = db.scalar(select(func.count()).select_from(ObsidianDoc)) or 0
    last_backup = db.scalar(select(BackupLog).order_by(BackupLog.created_at.desc()).limit(1))
    return HealthResponse(
        status="ok",
        version=settings.version,
        sqlite_status="wal_ok",
        obsidian_vault_configured=bool(settings.obsidian_vault_path),
        obsidian_watcher_active=obsidian_sync.is_watching,
        obsidian_doc_count=int(doc_count),
        obsidian_app_installed=detect_obsidian_installed(),
        obsidian_download_url=OBSIDIAN_DOWNLOAD_URL,
        last_backup_at=last_backup.created_at if last_backup else None,
        last_backup_status=last_backup.status if last_backup else None,
    )


@router.get(
    "/system/update-check",
    response_model=UpdateCheckResponse,
    dependencies=[Depends(require_auth)],
)
async def system_update_check(force: bool = False) -> UpdateCheckResponse:
    data = await check_for_updates(force=force)
    return UpdateCheckResponse(**data)


@router.get("/settings", response_model=SettingsPayload, dependencies=[Depends(require_auth)])
def get_settings() -> SettingsPayload:
    git_ready, git_remote = inspect_vault_git_status()
    return SettingsPayload(
        obsidian_vault_path=settings.obsidian_vault_path,
        obsidian_managed_prefix=settings.obsidian_managed_prefix,
        bark_url=settings.bark_url,
        tailscale_base_url=settings.tailscale_base_url,
        backup_git_enabled=settings.backup_git_enabled,
        obsidian_vault_git_ready=git_ready,
        obsidian_vault_git_remote=git_remote,
        telemetry_enabled=settings.telemetry_enabled,
        ui_locale=settings.ui_locale,  # type: ignore[arg-type]
        ui_theme=settings.ui_theme,  # type: ignore[arg-type]
        workspace_preset=settings.workspace_preset,  # type: ignore[arg-type]
        hidden_modules=list(settings.hidden_modules),
    )


@router.put("/settings", response_model=SettingsPayload, dependencies=[Depends(require_auth)])
def update_settings(
    payload: SettingsPayload,
    db: Session = Depends(get_db),
) -> SettingsPayload:
    prev_vault = settings.obsidian_vault_path
    prev_prefix = settings.obsidian_managed_prefix

    raw_prefix = payload.obsidian_managed_prefix.strip() or "Hyperman"
    if (
        raw_prefix.startswith(("/", "\\"))
        or ".." in raw_prefix.replace("\\", "/").split("/")
    ):
        raise HTTPException(
            status_code=400,
            detail="obsidian_managed_prefix must be a relative path without '..'",
        )

    settings.obsidian_vault_path = payload.obsidian_vault_path.strip()
    settings.obsidian_managed_prefix = raw_prefix
    settings.bark_url = payload.bark_url.strip()
    settings.tailscale_base_url = payload.tailscale_base_url.strip().rstrip("/")
    settings.backup_git_enabled = payload.backup_git_enabled
    settings.telemetry_enabled = payload.telemetry_enabled
    settings.ui_locale = payload.ui_locale
    settings.ui_theme = payload.ui_theme
    settings.workspace_preset = payload.workspace_preset
    settings.hidden_modules = _sanitize_hidden_modules(payload.hidden_modules)

    _upsert_setting(db, "obsidian_vault_path", settings.obsidian_vault_path)
    _upsert_setting(db, "obsidian_managed_prefix", settings.obsidian_managed_prefix)
    _upsert_setting(db, "bark_url", settings.bark_url)
    _upsert_setting(db, "tailscale_base_url", settings.tailscale_base_url)
    _upsert_setting(db, "backup_git_enabled", settings.backup_git_enabled)
    _upsert_setting(db, "telemetry_enabled", settings.telemetry_enabled)
    _upsert_setting(db, "ui_locale", settings.ui_locale)
    _upsert_setting(db, "ui_theme", settings.ui_theme)
    _upsert_setting(db, "workspace_preset", settings.workspace_preset)
    _upsert_setting(db, "hidden_modules", settings.hidden_modules)
    db.commit()

    if (
        settings.obsidian_vault_path != prev_vault
        or settings.obsidian_managed_prefix != prev_prefix
    ):
        obsidian_sync.start()
        if settings.obsidian_vault_path:
            obsidian_sync.reindex_all(db)

    return get_settings()


@router.patch(
    "/settings/preferences",
    response_model=SettingsPayload,
    dependencies=[Depends(require_auth)],
)
async def patch_ui_preferences(
    payload: UiPreferencesPatch,
    db: Session = Depends(get_db),
) -> SettingsPayload:
    if payload.ui_locale is not None:
        settings.ui_locale = payload.ui_locale
        _upsert_setting(db, "ui_locale", settings.ui_locale)
    if payload.ui_theme is not None:
        settings.ui_theme = payload.ui_theme
        _upsert_setting(db, "ui_theme", settings.ui_theme)
    if payload.workspace_preset is not None:
        settings.workspace_preset = payload.workspace_preset
        _upsert_setting(db, "workspace_preset", settings.workspace_preset)
    if payload.hidden_modules is not None:
        settings.hidden_modules = _sanitize_hidden_modules(payload.hidden_modules)
        _upsert_setting(db, "hidden_modules", settings.hidden_modules)
    db.commit()
    await event_hub.broadcast(
        "settings.updated",
        {
            "workspace_preset": settings.workspace_preset,
            "hidden_modules": list(settings.hidden_modules),
        },
    )
    return get_settings()


def _detect_lan_ip() -> str | None:
    """Detect a usable LAN IPv4 address for phone pairing."""
    if sys.platform == "darwin":
        for iface in ("en0", "en1", "en2"):
            try:
                proc = subprocess.run(
                    ["ipconfig", "getifaddr", iface],
                    capture_output=True,
                    text=True,
                    timeout=2,
                )
                ip = ipaddress.IPv4Address(proc.stdout.strip())
                if not ip.is_loopback and not ip.is_link_local:
                    return str(ip)
            except (OSError, ValueError, subprocess.SubprocessError):
                continue
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect(("223.5.5.5", 80))
            ip = sock.getsockname()[0]
            if ip and not ip.startswith(("127.", "169.254.")):
                return ip
        finally:
            sock.close()
    except Exception:
        pass
    return None


def detect_preferred_base_url() -> str:
    local_url = f"http://127.0.0.1:{settings.port}"
    lan_ip = _detect_lan_ip()
    lan_url = f"http://{lan_ip}:{settings.port}" if lan_ip else None
    return settings.tailscale_base_url or lan_url or local_url


@router.get(
    "/settings/pairing",
    response_model=PairingInfoResponse,
    dependencies=[Depends(require_auth)],
)
def get_pairing_info() -> PairingInfoResponse:
    from app.core.wechat_clawbot import generate_qr_svg_data_uri

    local_url = f"http://127.0.0.1:{settings.port}"
    lan_ip = _detect_lan_ip()
    lan_url = f"http://{lan_ip}:{settings.port}" if lan_ip else None
    base = settings.tailscale_base_url or lan_url or local_url
    pairing_url = f"{base}/?token={quote(settings.auth_token)}"
    token_preview = (
        f"{settings.auth_token[:6]}...{settings.auth_token[-4:]}"
        if len(settings.auth_token) > 12
        else "***"
    )
    return PairingInfoResponse(
        pairing_url=pairing_url,
        pairing_qr_svg=generate_qr_svg_data_uri(pairing_url),
        local_url=local_url,
        lan_ip=lan_ip,
        lan_url=lan_url,
        token_preview=token_preview,
        ios_shortcut_endpoint=f"{base}/api/v1/inbox",
    )


@router.post(
    "/backup/run",
    response_model=list[BackupLogResponse],
    dependencies=[Depends(require_auth)],
)
def trigger_backup(db: Session = Depends(get_db)) -> list[BackupLogResponse]:
    logs = [run_sqlite_snapshot(db)]
    git_log = run_git_backup(db)
    if git_log:
        logs.append(git_log)
    return [
        BackupLogResponse(
            id=item.id,
            backup_type=item.backup_type,
            status=item.status,
            detail=item.detail,
            created_at=item.created_at,
        )
        for item in logs
    ]


@router.get(
    "/backup/logs",
    response_model=list[BackupLogResponse],
    dependencies=[Depends(require_auth)],
)
def list_backup_logs(limit: int = 20, db: Session = Depends(get_db)) -> list[BackupLogResponse]:
    rows = db.scalars(select(BackupLog).order_by(BackupLog.created_at.desc()).limit(limit)).all()
    return [
        BackupLogResponse(
            id=item.id,
            backup_type=item.backup_type,
            status=item.status,
            detail=item.detail,
            created_at=item.created_at,
        )
        for item in rows
    ]


@router.get(
    "/backup/snapshots",
    response_model=list[BackupSnapshotItem],
    dependencies=[Depends(require_auth)],
)
def list_backup_snapshots() -> list[BackupSnapshotItem]:
    return [BackupSnapshotItem(**item) for item in list_sqlite_snapshots()]


@router.get(
    "/backup/snapshots/{filename}",
    dependencies=[Depends(require_auth)],
)
def download_backup_snapshot(filename: str) -> FileResponse:
    try:
        path = resolve_snapshot_path(filename)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return FileResponse(
        path=str(path),
        media_type="application/x-sqlite3",
        filename=path.name,
        headers={"Cache-Control": "no-store"},
    )


@router.post(
    "/backup/restore/{filename}",
    response_model=BackupRestoreResponse,
    dependencies=[Depends(require_auth)],
)
async def restore_from_snapshot(filename: str) -> BackupRestoreResponse:
    try:
        path = resolve_snapshot_path(filename)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    try:
        log, pre_name = await asyncio.to_thread(
            restore_sqlite_snapshot, path, source_label=path.name
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    with get_session_factory()() as fresh_db:
        load_runtime_settings_from_db(fresh_db)
    await event_hub.broadcast("system.restored", {"filename": path.name})
    return BackupRestoreResponse(
        ok=True,
        restored_from=path.name,
        pre_restore_backup=pre_name,
        detail=log.detail or f"Restored from {path.name}",
    )


@router.post(
    "/backup/import",
    response_model=BackupRestoreResponse,
    dependencies=[Depends(require_auth)],
)
async def import_backup_db(file: UploadFile = File(...)) -> BackupRestoreResponse:
    orig_name = Path(file.filename or "imported.db").name
    if not orig_name.lower().endswith(".db"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="仅支持导入 .db 格式的 Hyperman SQLite 数据库文件",
        )

    tmp_fd, tmp_name = tempfile.mkstemp(prefix="hyperman-import-", suffix=".db")
    tmp_path = Path(tmp_name)
    total = 0
    try:
        with os.fdopen(tmp_fd, "wb") as out:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_IMPORT_DB_BYTES:
                    raise HTTPException(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        detail="导入数据库文件不能超过 200MB",
                    )
                out.write(chunk)

        if total == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="上传文件为空",
            )

        try:
            log, pre_name = await asyncio.to_thread(
                restore_sqlite_snapshot, tmp_path, source_label=f"upload:{orig_name}"
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

        with get_session_factory()() as fresh_db:
            load_runtime_settings_from_db(fresh_db)
        await event_hub.broadcast("system.restored", {"filename": orig_name})
        return BackupRestoreResponse(
            ok=True,
            restored_from=orig_name,
            pre_restore_backup=pre_name,
            detail=log.detail or f"Imported {orig_name}",
        )
    finally:
        tmp_path.unlink(missing_ok=True)
