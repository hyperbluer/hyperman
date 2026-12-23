"""Obsidian bidirectional sync engine: watchdog + YAML Frontmatter + SHA-256 anti-loop."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import platform
import re
import shutil
import threading
import time
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any

import yaml
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from watchdog.events import FileSystemEvent, FileSystemEventHandler
from watchdog.observers import Observer

from app.api.ws import event_hub
from app.config import settings
from app.core.ids import new_ulid, utc_now_iso
from app.core.sanitizer import assert_no_secrets
from app.db.database import delete_obsidian_fts, get_session_factory, upsert_obsidian_fts
from app.db.models import MemoryVector, ObsidianDoc

logger = logging.getLogger("hyperman.obsidian")

_FRONTMATTER_RE = re.compile(r"^---\r?\n(.*?)\r?\n---\r?\n?", re.DOTALL)

OBSIDIAN_DOWNLOAD_URL = "https://obsidian.md/download"

MANAGED_SUBDIRS = [
    "Notes",
    "Daily",
    "Clippings",
    "Investing/Stocks",
    "Investing/Sectors",
    "Investing/Reviews",
    "Business/Opportunities",
    "Business/Projects",
    "Business/Contacts",
    "Software",
]


def detect_obsidian_installed() -> bool:
    """Detect whether the Obsidian desktop app is installed on this machine."""
    override = os.environ.get("HYPERMAN_OBSIDIAN_INSTALLED", "").strip().lower()
    if override in {"1", "true", "yes"}:
        return True
    if override in {"0", "false", "no"}:
        return False

    sysname = platform.system().lower()
    home = Path.home()
    candidates: list[Path] = []
    if sysname == "darwin":
        candidates = [
            Path("/Applications/Obsidian.app"),
            home / "Applications" / "Obsidian.app",
            home / "Library" / "Application Support" / "obsidian",
        ]
    elif sysname == "windows":
        local_app = Path(os.environ.get("LOCALAPPDATA", str(home / "AppData" / "Local")))
        roaming_app = Path(os.environ.get("APPDATA", str(home / "AppData" / "Roaming")))
        prog_files = Path(os.environ.get("PROGRAMFILES", r"C:\Program Files"))
        candidates = [
            local_app / "Programs" / "Obsidian" / "Obsidian.exe",
            local_app / "Obsidian" / "Obsidian.exe",
            prog_files / "Obsidian" / "Obsidian.exe",
            roaming_app / "obsidian",
        ]
    else:
        if shutil.which("obsidian"):
            return True
        candidates = [
            Path("/usr/bin/obsidian"),
            Path("/opt/Obsidian"),
            home / ".config" / "obsidian",
        ]

    return any(p.exists() for p in candidates)


def compute_sha256(content: str) -> str:
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def parse_markdown_frontmatter(raw_text: str) -> tuple[dict[str, Any], str]:
    match = _FRONTMATTER_RE.match(raw_text)
    if not match:
        return {}, raw_text
    fm_raw = match.group(1)
    body = raw_text[match.end() :]
    try:
        parsed = yaml.safe_load(fm_raw)
        if not isinstance(parsed, dict):
            parsed = {}
    except yaml.YAMLError:
        parsed = {}
    return parsed, body


def render_markdown_frontmatter(frontmatter: dict[str, Any], body: str) -> str:
    fm_yaml = yaml.safe_dump(
        frontmatter,
        allow_unicode=True,
        sort_keys=False,
        default_flow_style=False,
    ).strip()
    body_clean = body.lstrip("\n")
    return f"---\n{fm_yaml}\n---\n\n{body_clean}"


def infer_doc_type(rel_path: str) -> str:
    parts = [p.lower() for p in Path(rel_path).parts]
    if "daily" in parts:
        return "daily"
    if "clippings" in parts:
        return "clipping"
    if "stocks" in parts:
        return "stock"
    if "sectors" in parts:
        return "sector"
    if "opportunities" in parts:
        return "opportunity"
    if "projects" in parts:
        return "project"
    if "software" in parts:
        return "software"
    return "note"


def slugify_filename(title: str) -> str:
    cleaned = re.sub(r"[\\/:*?\"<>|]+", "-", title).strip()
    cleaned = re.sub(r"\s+", "-", cleaned)
    return cleaned[:80] or "untitled"


class _DebouncedMarkdownHandler(FileSystemEventHandler):
    def __init__(self, manager: ObsidianSyncManager) -> None:
        self.manager = manager

    def _handle(self, path_str: str, deleted: bool = False) -> None:
        path = Path(path_str)
        if path.suffix.lower() != ".md":
            return
        self.manager.schedule_file_sync(path, deleted=deleted)

    def on_created(self, event: FileSystemEvent) -> None:
        if not event.is_directory:
            self._handle(str(event.src_path), deleted=False)

    def on_modified(self, event: FileSystemEvent) -> None:
        if not event.is_directory:
            self._handle(str(event.src_path), deleted=False)

    def on_deleted(self, event: FileSystemEvent) -> None:
        if not event.is_directory:
            self._handle(str(event.src_path), deleted=True)

    def on_moved(self, event: FileSystemEvent) -> None:
        if not event.is_directory:
            self._handle(str(event.src_path), deleted=True)
            self._handle(str(event.dest_path), deleted=False)


class ObsidianSyncManager:
    """Watches managed Obsidian folder and keeps SQLite metadata + FTS5 in sync."""

    def __init__(self) -> None:
        self._observer: Observer | None = None
        self._ignore_until: dict[str, float] = {}
        self._pending_timers: dict[str, threading.Timer] = {}
        self._lock = threading.Lock()

    @property
    def vault_root(self) -> Path | None:
        raw = (settings.obsidian_vault_path or "").strip()
        if not raw:
            return None
        return Path(raw).expanduser().resolve()

    @property
    def managed_root(self) -> Path | None:
        root = self.vault_root
        if not root:
            return None
        prefix = settings.obsidian_managed_prefix.strip().strip("/")
        if not prefix:
            return root
        candidate = (root / prefix).resolve()
        if not candidate.is_relative_to(root):
            logger.warning("Ignoring invalid obsidian_managed_prefix escaping vault: %s", prefix)
            return root / "Hyperman"
        return candidate

    @property
    def is_watching(self) -> bool:
        return self._observer is not None and self._observer.is_alive()

    def ensure_managed_dirs(self) -> Path | None:
        managed = self.managed_root
        if not managed:
            return None
        managed.mkdir(parents=True, exist_ok=True)
        for sub in MANAGED_SUBDIRS:
            (managed / sub).mkdir(parents=True, exist_ok=True)
        return managed

    def start(self) -> None:
        self.stop()
        managed = self.ensure_managed_dirs()
        if not managed:
            logger.info("Obsidian vault path not configured; watcher idle.")
            return

        observer = Observer()
        observer.schedule(_DebouncedMarkdownHandler(self), str(managed), recursive=True)
        observer.daemon = True
        observer.start()
        self._observer = observer
        logger.info("Obsidian watcher started on %s", managed)

    def stop(self) -> None:
        if self._observer:
            try:
                self._observer.stop()
                self._observer.join(timeout=3)
            except Exception:
                pass
            self._observer = None
        with self._lock:
            for timer in self._pending_timers.values():
                timer.cancel()
            self._pending_timers.clear()

    def mark_internal_write(self, file_path: Path, ttl_seconds: float = 2.0) -> None:
        with self._lock:
            self._ignore_until[str(file_path.resolve())] = time.monotonic() + ttl_seconds

    def _should_ignore(self, file_path: Path) -> bool:
        key = str(file_path.resolve())
        with self._lock:
            deadline = self._ignore_until.get(key)
            if deadline is None:
                return False
            if time.monotonic() <= deadline:
                return True
            self._ignore_until.pop(key, None)
            return False

    def schedule_file_sync(self, file_path: Path, *, deleted: bool = False) -> None:
        if self._should_ignore(file_path):
            return
        key = str(file_path.resolve())
        with self._lock:
            existing = self._pending_timers.pop(key, None)
            if existing:
                existing.cancel()
            timer = threading.Timer(
                0.5,
                self._sync_file_worker,
                args=(file_path, deleted),
            )
            timer.daemon = True
            self._pending_timers[key] = timer
            timer.start()

    def _sync_file_worker(self, file_path: Path, deleted: bool) -> None:
        key = str(file_path.resolve())
        with self._lock:
            self._pending_timers.pop(key, None)

        factory = get_session_factory()
        try:
            with factory() as db:
                if deleted or not file_path.exists():
                    removed_id = self.remove_file_from_index(db, file_path)
                    db.commit()
                    if removed_id:
                        event_hub.broadcast_threadsafe(
                            "obsidian.changed",
                            {"action": "deleted", "doc_id": removed_id},
                        )
                    return

                doc = self.index_file(db, file_path)
                db.commit()
                if doc:
                    if doc.rel_path.endswith("/Memory.md") or doc.rel_path == "Memory.md":
                        try:
                            from app.core.memory_engine import (
                                import_memories_from_obsidian_markdown,
                            )

                            stats = import_memories_from_obsidian_markdown(
                                db, file_path.read_text(encoding="utf-8", errors="replace")
                            )
                            if stats["created"] or stats["updated"]:
                                event_hub.broadcast_threadsafe(
                                    "memories.updated",
                                    {"action": "imported_from_obsidian", **stats},
                                )
                        except Exception as mem_exc:
                            logger.warning("Memory.md reverse sync skipped: %s", mem_exc)
                    event_hub.broadcast_threadsafe(
                        "obsidian.changed",
                        {"action": "updated", "doc_id": doc.id, "rel_path": doc.rel_path},
                    )
        except Exception as exc:
            logger.warning("Obsidian background file sync failed for %s: %s", file_path, exc)

    def _to_rel_path(self, file_path: Path) -> str:
        root = self.vault_root
        if not root:
            return file_path.name
        return file_path.resolve().relative_to(root).as_posix()

    def normalize_managed_subdir(self, raw_subdir: str) -> str:
        """Normalize a user-provided folder path relative to managed_root."""
        cleaned = (raw_subdir or "").replace("\\", "/").strip().strip("/")
        prefix = settings.obsidian_managed_prefix.strip().strip("/")
        if prefix and (cleaned == prefix or cleaned.startswith(f"{prefix}/")):
            cleaned = cleaned[len(prefix) :].strip("/")
        if not cleaned:
            raise ValueError("目录名称不能为空")
        parts = PurePosixPath(cleaned).parts
        safe_parts: list[str] = []
        for part in parts:
            seg = part.strip()
            if not seg or seg in {".", ".."}:
                raise ValueError(f"非法目录路径：{raw_subdir}")
            if seg.startswith("."):
                raise ValueError(f"目录名不能以点号开头：{seg}")
            if re.search(r'[<>:"|?*\x00-\x1f]', seg):
                raise ValueError(f"目录名包含非法字符：{seg}")
            safe_parts.append(seg)
        return "/".join(safe_parts)

    def list_managed_folders(self) -> list[str]:
        """Return all managed subdirs (including empty custom folders) under managed_root."""
        managed = self.managed_root
        if not managed or not managed.exists():
            return []
        managed_resolved = managed.resolve()
        folders: set[str] = set()
        for dirpath, dirnames, _filenames in os.walk(managed_resolved):
            # Skip hidden folders such as .obsidian / .trash / .git
            dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
            cur = Path(dirpath).resolve()
            if cur == managed_resolved:
                continue
            try:
                rel = cur.relative_to(managed_resolved).as_posix()
            except ValueError:
                continue
            if rel and not any(part.startswith(".") for part in PurePosixPath(rel).parts):
                folders.add(rel)
        return sorted(folders)

    def create_folder(self, raw_subdir: str) -> tuple[str, str]:
        """Create a custom folder under managed_root and return (subdir, vault_rel_path)."""
        managed = self.ensure_managed_dirs()
        if not managed:
            raise RuntimeError(
                "OBSIDIAN_VAULT_PATH is not configured. Configure it in Settings first."
            )
        subdir = self.normalize_managed_subdir(raw_subdir)
        managed_resolved = managed.resolve()
        target_dir = (managed_resolved / subdir).resolve()
        if not target_dir.is_relative_to(managed_resolved) or target_dir == managed_resolved:
            raise ValueError(f"非法目录路径：{raw_subdir}")
        target_dir.mkdir(parents=True, exist_ok=True)
        return subdir, self._to_rel_path(target_dir)

    def delete_doc(self, db: Session, doc: ObsidianDoc) -> str:
        """Delete a note file from disk and remove its DB, FTS5, and vector records."""
        root = self.vault_root
        if not root:
            raise RuntimeError("OBSIDIAN_VAULT_PATH is not configured")
        file_path = (root / doc.rel_path).resolve()
        if not file_path.is_relative_to(root):
            raise ValueError(f"Invalid Obsidian document path: {doc.rel_path}")

        doc_id = doc.id
        rel_path = doc.rel_path
        if file_path.exists() and file_path.is_file():
            self.mark_internal_write(file_path, ttl_seconds=3.0)
            file_path.unlink(missing_ok=True)

        delete_obsidian_fts(db, doc_id)
        db.execute(
            delete(MemoryVector).where(
                MemoryVector.entity_type == "obsidian",
                MemoryVector.entity_id == doc_id,
            )
        )
        db.delete(doc)
        db.commit()
        return rel_path

    def delete_folder(
        self,
        db: Session,
        raw_subdir: str,
        *,
        recursive: bool = False,
    ) -> dict[str, Any]:
        """Delete a folder under managed_root. Requires recursive=True when non-empty."""
        managed = self.managed_root
        if not managed:
            raise RuntimeError("OBSIDIAN_VAULT_PATH is not configured")
        subdir = self.normalize_managed_subdir(raw_subdir)
        managed_resolved = managed.resolve()
        target_dir = (managed_resolved / subdir).resolve()
        if not target_dir.is_relative_to(managed_resolved) or target_dir == managed_resolved:
            raise ValueError("不允许删除知识库根目录")
        if not target_dir.exists() or not target_dir.is_dir():
            raise FileNotFoundError(f"目录不存在：{subdir}")

        folder_rel = self._to_rel_path(target_dir)
        md_files = list(target_dir.rglob("*.md"))
        any_entries = list(target_dir.iterdir())
        if any_entries and not recursive:
            raise PermissionError(
                f"目录「{subdir}」非空（包含 {len(md_files)} 篇笔记 / {len(any_entries)} 个子项），"
                "请确认后强制删除"
            )

        for md_file in md_files:
            self.mark_internal_write(md_file, ttl_seconds=3.0)

        prefix_match = f"{folder_rel}/"
        docs = db.scalars(
            select(ObsidianDoc).where(ObsidianDoc.rel_path.like(f"{prefix_match}%"))
        ).all()
        deleted_doc_ids: list[str] = []
        for doc in docs:
            deleted_doc_ids.append(doc.id)
            delete_obsidian_fts(db, doc.id)
            db.execute(
                delete(MemoryVector).where(
                    MemoryVector.entity_type == "obsidian",
                    MemoryVector.entity_id == doc.id,
                )
            )
            db.delete(doc)

        if recursive:
            shutil.rmtree(target_dir)
        else:
            target_dir.rmdir()

        db.commit()
        return {
            "path": subdir,
            "rel_path": folder_rel,
            "deleted_docs": len(deleted_doc_ids),
        }

    def remove_file_from_index(self, db: Session, file_path: Path) -> str | None:
        try:
            rel_path = self._to_rel_path(file_path)
        except ValueError:
            return None
        doc = db.scalar(select(ObsidianDoc).where(ObsidianDoc.rel_path == rel_path))
        if not doc:
            return None
        doc_id = doc.id
        delete_obsidian_fts(db, doc_id)
        db.execute(
            delete(MemoryVector).where(
                MemoryVector.entity_type == "obsidian",
                MemoryVector.entity_id == doc_id,
            )
        )
        db.delete(doc)
        return doc_id

    def index_file(self, db: Session, file_path: Path) -> ObsidianDoc | None:
        if not file_path.exists() or file_path.suffix.lower() != ".md":
            return None
        try:
            raw_text = file_path.read_text(encoding="utf-8")
            rel_path = self._to_rel_path(file_path)
        except Exception as exc:
            logger.warning("Failed reading markdown %s: %s", file_path, exc)
            return None

        content_hash = compute_sha256(raw_text)
        existing = db.scalar(select(ObsidianDoc).where(ObsidianDoc.rel_path == rel_path))
        if existing and existing.content_hash == content_hash:
            return existing

        frontmatter, body = parse_markdown_frontmatter(raw_text)
        doc_id = str(
            frontmatter.get("hyperman_id") or (existing.id if existing else new_ulid("doc"))
        )
        doc_type = str(frontmatter.get("hyperman_type") or infer_doc_type(rel_path))
        title = str(frontmatter.get("title") or file_path.stem)
        raw_tags = frontmatter.get("tags") or []
        if isinstance(raw_tags, str):
            tags = [t.strip() for t in raw_tags.split(",") if t.strip()]
        elif isinstance(raw_tags, list):
            tags = [str(t).strip() for t in raw_tags if str(t).strip()]
        else:
            tags = []

        now = utc_now_iso()
        mtime = file_path.stat().st_mtime

        # Check if doc_id already exists under another path (renamed file)
        doc = existing or db.get(ObsidianDoc, doc_id)
        if doc is None:
            doc = ObsidianDoc(
                id=doc_id,
                rel_path=rel_path,
                doc_type=doc_type,
                title=title,
                tags=json.dumps(tags, ensure_ascii=False),
                frontmatter_json=json.dumps(frontmatter, ensure_ascii=False, default=str),
                content_hash=content_hash,
                file_mtime=mtime,
                updated_at=now,
            )
            db.add(doc)
        else:
            doc.rel_path = rel_path
            doc.doc_type = doc_type
            doc.title = title
            doc.tags = json.dumps(tags, ensure_ascii=False)
            doc.frontmatter_json = json.dumps(frontmatter, ensure_ascii=False, default=str)
            doc.content_hash = content_hash
            doc.file_mtime = mtime
            doc.updated_at = now

        upsert_obsidian_fts(db, doc.id, title, tags, body)
        return doc

    def reindex_all(self, db: Session) -> dict[str, int]:
        managed = self.ensure_managed_dirs()
        if not managed:
            return {"indexed": 0, "removed": 0}

        seen_rel_paths: set[str] = set()
        indexed = 0
        for md_file in sorted(managed.rglob("*.md")):
            doc = self.index_file(db, md_file)
            if doc:
                seen_rel_paths.add(doc.rel_path)
                indexed += 1

        removed = 0
        existing_docs = db.scalars(select(ObsidianDoc)).all()
        for doc in existing_docs:
            if doc.rel_path not in seen_rel_paths:
                delete_obsidian_fts(db, doc.id)
                db.delete(doc)
                removed += 1

        db.commit()
        return {"indexed": indexed, "removed": removed}

    def read_doc_content(self, doc: ObsidianDoc) -> tuple[dict[str, Any], str]:
        root = self.vault_root
        if not root:
            return json.loads(doc.frontmatter_json or "{}"), ""
        file_path = (root / doc.rel_path).resolve()
        if not file_path.is_relative_to(root) or not file_path.exists():
            return json.loads(doc.frontmatter_json or "{}"), ""
        raw_text = file_path.read_text(encoding="utf-8")
        return parse_markdown_frontmatter(raw_text)

    def update_doc(
        self,
        db: Session,
        doc: ObsidianDoc,
        *,
        title: str | None = None,
        tags: list[str] | None = None,
        frontmatter_patch: dict[str, Any] | None = None,
        body: str | None = None,
    ) -> tuple[ObsidianDoc, dict[str, Any], str]:
        assert_no_secrets(title, body, json.dumps(frontmatter_patch or {}, ensure_ascii=False))

        root = self.vault_root
        if not root:
            raise RuntimeError("OBSIDIAN_VAULT_PATH is not configured")
        file_path = (root / doc.rel_path).resolve()
        if not file_path.is_relative_to(root):
            raise ValueError(f"Invalid Obsidian document path: {doc.rel_path}")
        if not file_path.exists():
            raise FileNotFoundError(f"Markdown file missing on disk: {doc.rel_path}")

        current_fm, current_body = parse_markdown_frontmatter(file_path.read_text(encoding="utf-8"))
        new_fm = dict(current_fm)
        new_fm["hyperman_id"] = doc.id
        new_fm.setdefault("hyperman_type", doc.doc_type)

        if frontmatter_patch:
            new_fm.update(frontmatter_patch)
        if title is not None:
            new_fm["title"] = title
        if tags is not None:
            new_fm["tags"] = tags
        new_fm["updated_at"] = utc_now_iso()

        # Conflict protection: keep disk body intact unless explicitly provided
        final_body = current_body if body is None else body
        rendered = render_markdown_frontmatter(new_fm, final_body)

        self.mark_internal_write(file_path)
        file_path.write_text(rendered, encoding="utf-8")

        updated_doc = self.index_file(db, file_path)
        db.commit()
        assert updated_doc is not None
        return updated_doc, new_fm, final_body

    def create_clipping(
        self,
        db: Session,
        *,
        title: str,
        source_url: str,
        summary: str,
        markdown_body: str,
        tags: list[str] | None = None,
    ) -> ObsidianDoc:
        assert_no_secrets(title, summary, markdown_body)

        managed = self.ensure_managed_dirs()
        if not managed:
            raise RuntimeError(
                "OBSIDIAN_VAULT_PATH is not configured. Configure it in Settings first."
            )

        doc_id = new_ulid("clip")
        date_prefix = datetime.now().strftime("%Y-%m-%d")
        slug = slugify_filename(title)
        clippings_dir = managed / "Clippings"
        clippings_dir.mkdir(parents=True, exist_ok=True)
        file_path = clippings_dir / f"{date_prefix}-{slug}.md"
        if file_path.exists():
            file_path = clippings_dir / f"{date_prefix}-{slug}-{doc_id[-6:]}.md"

        final_tags = sorted(set((tags or []) + ["clipping"]))
        fm: dict[str, Any] = {
            "hyperman_id": doc_id,
            "hyperman_type": "clipping",
            "title": title,
            "source_url": source_url,
            "tags": final_tags,
            "status": "archived",
            "related_ids": [],
            "updated_at": utc_now_iso(),
        }
        body = (
            f"# {title}\n\n"
            f"> **来源**: {source_url}\n\n"
            f"## AI 摘要\n\n{summary}\n\n"
            f"## 正文\n\n{markdown_body}\n"
        )
        rendered = render_markdown_frontmatter(fm, body)

        self.mark_internal_write(file_path)
        file_path.write_text(rendered, encoding="utf-8")

        doc = self.index_file(db, file_path)
        db.commit()
        assert doc is not None
        return doc

    def create_or_append_structured_note(
        self,
        db: Session,
        *,
        subdir: str,
        filename: str,
        doc_type: str,
        title: str,
        body: str,
        tags: list[str] | None = None,
        related_ids: list[str] | None = None,
        extra_frontmatter: dict[str, Any] | None = None,
        append_if_exists: bool = False,
    ) -> ObsidianDoc:
        """Create a managed Obsidian Markdown note (or append section for Daily notes)."""
        assert_no_secrets(title, body)

        managed = self.ensure_managed_dirs()
        if not managed:
            raise RuntimeError(
                "OBSIDIAN_VAULT_PATH is not configured. Configure it in Settings first."
            )

        managed_resolved = managed.resolve()
        target_dir = (managed_resolved / subdir).resolve()
        if not target_dir.is_relative_to(managed_resolved):
            raise ValueError(f"Invalid Obsidian subdir: {subdir}")
        target_dir.mkdir(parents=True, exist_ok=True)
        raw_stem = filename[:-3] if filename.endswith(".md") else filename
        safe_name = f"{slugify_filename(raw_stem)}.md"
        file_path = (target_dir / safe_name).resolve()
        if not file_path.is_relative_to(managed_resolved):
            raise ValueError(f"Invalid Obsidian note path: {filename}")

        if file_path.exists() and append_if_exists:
            current_fm, current_body = parse_markdown_frontmatter(
                file_path.read_text(encoding="utf-8")
            )
            merged_fm = dict(current_fm)
            merged_fm.setdefault("hyperman_id", new_ulid(doc_type[:4] or "doc"))
            merged_fm.setdefault("hyperman_type", doc_type)
            merged_fm.setdefault("title", title)
            existing_tags = merged_fm.get("tags") or []
            if isinstance(existing_tags, list):
                merged_fm["tags"] = sorted(set([str(t) for t in existing_tags] + (tags or [])))
            merged_fm["updated_at"] = utc_now_iso()
            combined_body = current_body.rstrip() + "\n\n" + body.lstrip()
            rendered = render_markdown_frontmatter(merged_fm, combined_body)
        else:
            doc_id = new_ulid(doc_type[:4] or "doc")
            if file_path.exists() and not append_if_exists:
                stem = file_path.stem
                file_path = target_dir / f"{stem}-{doc_id[-6:]}.md"
            fm: dict[str, Any] = {
                "hyperman_id": doc_id,
                "hyperman_type": doc_type,
                "title": title,
                "tags": sorted(set(tags or [doc_type])),
                "status": "active",
                "related_ids": related_ids or [],
                "updated_at": utc_now_iso(),
            }
            if extra_frontmatter:
                fm.update(extra_frontmatter)
            rendered = render_markdown_frontmatter(fm, body)

        self.mark_internal_write(file_path)
        file_path.write_text(rendered, encoding="utf-8")

        doc = self.index_file(db, file_path)
        db.commit()
        assert doc is not None
        return doc


obsidian_sync = ObsidianSyncManager()
