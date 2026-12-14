"""SQLite online hot backup (.backup API), snapshot restore/import, and optional Git sync."""

from __future__ import annotations

import logging
import os
import re
import sqlite3
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from app import config as cfg_module
from app.core.ids import new_ulid, utc_now_iso
from app.db.database import get_engine, get_session_factory, init_database
from app.db.models import BackupLog

logger = logging.getLogger("hyperman.backup")

_SAFE_SNAPSHOT_NAME_RE = re.compile(r"^[A-Za-z0-9._-]+\.db$")
_REQUIRED_TABLES = {"inbox_items", "todos", "system_settings"}
MAX_IMPORT_DB_BYTES = 200 * 1024 * 1024  # 200 MB


def _create_raw_sqlite_backup(src_path: Path, dst_path: Path) -> None:
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    src = sqlite3.connect(str(src_path), timeout=15.0)
    dst = sqlite3.connect(str(dst_path), timeout=15.0)
    try:
        with dst:
            src.backup(dst)
    finally:
        dst.close()
        src.close()
    if os.name != "nt":
        try:
            os.chmod(dst_path, 0o600)
        except OSError:
            pass


def run_sqlite_snapshot(db: Session, *, prefix: str = "hyperman") -> BackupLog:
    settings = cfg_module.settings
    timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    settings.backups_dir.mkdir(parents=True, exist_ok=True)
    target_path = settings.backups_dir / f"{prefix}-{timestamp}.db"
    if target_path.exists():
        target_path = settings.backups_dir / f"{prefix}-{timestamp}-{new_ulid()[-4:]}.db"

    status = "success"
    detail = str(target_path)
    try:
        _create_raw_sqlite_backup(settings.db_path, target_path)
        # Keep only the latest 30 automatic snapshots to prevent unbounded disk growth
        snapshots = sorted(
            settings.backups_dir.glob("hyperman-*.db"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for old_snap in snapshots[30:]:
            try:
                old_snap.unlink(missing_ok=True)
            except OSError:
                pass
        size_kb = round(target_path.stat().st_size / 1024, 1)
        detail = f"{target_path.name} ({size_kb} KB)"
    except Exception as exc:
        logger.exception("SQLite snapshot backup failed")
        try:
            target_path.unlink(missing_ok=True)
        except OSError:
            pass
        status = "failed"
        detail = str(exc)

    log = BackupLog(
        id=new_ulid("bkp"),
        backup_type="sqlite_snapshot",
        status=status,
        detail=detail,
        created_at=utc_now_iso(),
    )
    db.add(log)
    db.commit()
    db.refresh(log)
    return log


def list_sqlite_snapshots() -> list[dict[str, Any]]:
    backups_dir = cfg_module.settings.backups_dir
    if not backups_dir.exists():
        return []
    items: list[dict[str, Any]] = []
    for path in backups_dir.glob("*.db"):
        if not path.is_file() or not _SAFE_SNAPSHOT_NAME_RE.match(path.name):
            continue
        try:
            stat = path.stat()
        except OSError:
            continue
        created_iso = datetime.fromtimestamp(stat.st_mtime, tz=UTC).isoformat(timespec="seconds")
        items.append(
            {
                "filename": path.name,
                "size_bytes": stat.st_size,
                "size_kb": round(stat.st_size / 1024, 1),
                "created_at": created_iso,
            }
        )
    items.sort(key=lambda x: (x["created_at"], x["filename"]), reverse=True)
    return items


def resolve_snapshot_path(filename: str) -> Path:
    clean = (filename or "").strip()
    if not _SAFE_SNAPSHOT_NAME_RE.match(clean) or ".." in clean:
        raise ValueError("Invalid snapshot filename")
    base = cfg_module.settings.backups_dir.resolve()
    target = (base / clean).resolve()
    if not target.is_relative_to(base) or not target.is_file():
        raise FileNotFoundError(f"Snapshot not found: {clean}")
    return target


def validate_sqlite_snapshot(db_file: Path) -> None:
    if not db_file.is_file() or db_file.stat().st_size < 100:
        raise ValueError("无效的数据库文件（文件不存在或过小）")
    with db_file.open("rb") as fh:
        header = fh.read(16)
    if header != b"SQLite format 3\x00":
        raise ValueError("文件不是有效的 SQLite 3 数据库")
    conn = sqlite3.connect(f"file:{db_file}?mode=ro", uri=True, timeout=10.0)
    try:
        qc = conn.execute("PRAGMA quick_check;").fetchone()
        if not qc or str(qc[0]).lower() != "ok":
            raise ValueError(f"数据库完整性校验失败: {qc}")
        tables = {
            str(row[0])
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table';"
            ).fetchall()
        }
        missing = _REQUIRED_TABLES - tables
        if missing:
            raise ValueError(
                f"该文件不是 Hyperman 数据库（缺少核心表：{', '.join(sorted(missing))}）"
            )
    finally:
        conn.close()


def restore_sqlite_snapshot(source_path: Path, *, source_label: str) -> tuple[BackupLog, str]:
    """Safely restore SQLite DB from a validated snapshot after taking a pre-restore backup."""
    validate_sqlite_snapshot(source_path)

    settings = cfg_module.settings
    settings.backups_dir.mkdir(parents=True, exist_ok=True)
    pre_name = f"pre-restore-{datetime.now().strftime('%Y%m%d-%H%M%S')}.db"
    pre_path = settings.backups_dir / pre_name
    if pre_path.exists():
        pre_name = f"pre-restore-{datetime.now().strftime('%Y%m%d-%H%M%S')}-{new_ulid()[-4:]}.db"
        pre_path = settings.backups_dir / pre_name

    # 1. Always take a safety snapshot of the current database before overwriting
    if settings.db_path.exists():
        _create_raw_sqlite_backup(settings.db_path, pre_path)

    # 2. Release pooled SQLAlchemy connections, then atomically copy snapshot into live DB
    try:
        get_engine().dispose()
    except Exception:
        pass

    _create_raw_sqlite_backup(source_path, settings.db_path)

    # 3. Re-initialize SQLAlchemy engine / ensure any newer migrations exist
    init_database(settings.db_path)

    factory = get_session_factory()
    with factory() as db:
        log = BackupLog(
            id=new_ulid("bkp"),
            backup_type="sqlite_restore",
            status="success",
            detail=f"restored from {source_label} (safety backup: {pre_name})",
            created_at=utc_now_iso(),
        )
        db.add(log)
        db.commit()
        db.refresh(log)
        return log, pre_name


def inspect_vault_git_status() -> tuple[bool, str | None]:
    """Check whether the configured Obsidian Vault is a Git repo and has a remote."""
    raw = (cfg_module.settings.obsidian_vault_path or "").strip()
    if not raw:
        return False, None
    vault = Path(raw).expanduser().resolve()
    if not (vault / ".git").exists():
        return False, None
    try:
        proc = subprocess.run(
            ["git", "-C", str(vault), "remote"],
            capture_output=True,
            text=True,
            timeout=2,
        )
        remotes = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
        return True, (remotes[0] if remotes else None)
    except Exception:
        return True, None


def run_git_backup(db: Session) -> BackupLog | None:
    settings = cfg_module.settings
    if not settings.backup_git_enabled or not settings.obsidian_vault_path:
        return None
    vault = Path(settings.obsidian_vault_path).expanduser().resolve()
    if not (vault / ".git").exists():
        log = BackupLog(
            id=new_ulid("bkp"),
            backup_type="git_push",
            status="skipped",
            detail=(
                "Obsidian Vault 尚未初始化 Git（缺少 .git 目录），"
                "请先在 Vault 目录执行 git init 并绑定私有远端仓库"
            ),
            created_at=utc_now_iso(),
        )
        db.add(log)
        db.commit()
        db.refresh(log)
        return log

    status = "success"
    detail = "committed and pushed"
    try:
        subprocess.run(
            ["git", "-C", str(vault), "add", "-A"],
            check=True,
            capture_output=True,
            timeout=30,
        )
        diff = subprocess.run(
            ["git", "-C", str(vault), "diff", "--cached", "--quiet"],
            capture_output=True,
            timeout=30,
        )
        if diff.returncode == 0:
            detail = "no changes to commit"
        else:
            msg = f"chore(hyperman): auto backup {datetime.now().strftime('%Y-%m-%d %H:%M')}"
            subprocess.run(
                ["git", "-C", str(vault), "-c", "commit.gpgsign=false", "commit", "-m", msg],
                check=True,
                capture_output=True,
                timeout=30,
            )
            subprocess.run(
                ["git", "-C", str(vault), "push"],
                check=True,
                capture_output=True,
                timeout=30,
            )
    except Exception as exc:
        logger.warning("Git backup failed: %s", exc)
        status = "failed"
        detail = str(exc)

    log = BackupLog(
        id=new_ulid("bkp"),
        backup_type="git_push",
        status=status,
        detail=detail,
        created_at=utc_now_iso(),
    )
    db.add(log)
    db.commit()
    db.refresh(log)
    return log
