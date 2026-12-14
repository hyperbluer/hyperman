"""SQLite WAL initialization, session factory, and FTS5 helpers."""

from __future__ import annotations

from collections.abc import Generator
from pathlib import Path

from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.db.models import Base

_engine: Engine | None = None
_SessionLocal: sessionmaker[Session] | None = None


def _configure_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL;")
    cursor.execute("PRAGMA foreign_keys=ON;")
    cursor.execute("PRAGMA synchronous=NORMAL;")
    cursor.execute("PRAGMA busy_timeout=15000;")
    cursor.close()


def init_database(db_path: Path | None = None) -> Engine:
    global _engine, _SessionLocal
    target = db_path or settings.db_path
    target.parent.mkdir(parents=True, exist_ok=True)

    _engine = create_engine(
        f"sqlite:///{target}",
        connect_args={"check_same_thread": False, "timeout": 15.0},
        future=True,
    )
    event.listen(_engine, "connect", _configure_sqlite_pragmas)
    _SessionLocal = sessionmaker(bind=_engine, autocommit=False, autoflush=False, future=True)

    Base.metadata.create_all(bind=_engine)

    with _engine.begin() as conn:
        # Lightweight idempotent column migrations for existing SQLite databases
        chat_cols = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(chat_conversations)")).fetchall()
        }
        if "context_summary" not in chat_cols:
            conn.execute(text("ALTER TABLE chat_conversations ADD COLUMN context_summary TEXT"))
        if "summary_until_msg_id" not in chat_cols:
            conn.execute(
                text("ALTER TABLE chat_conversations ADD COLUMN summary_until_msg_id VARCHAR(64)")
            )

        conn.execute(
            text(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS obsidian_fts USING fts5(
                    doc_id UNINDEXED,
                    title,
                    tags,
                    body,
                    tokenize='unicode61'
                );
                """
            )
        )
    return _engine


def get_engine() -> Engine:
    if _engine is None:
        return init_database()
    return _engine


def get_session_factory() -> sessionmaker[Session]:
    if _SessionLocal is None:
        init_database()
    assert _SessionLocal is not None
    return _SessionLocal


def get_db() -> Generator[Session, None, None]:
    factory = get_session_factory()
    db = factory()
    try:
        yield db
    finally:
        db.close()


def upsert_obsidian_fts(db: Session, doc_id: str, title: str, tags: list[str], body: str) -> None:
    db.execute(text("DELETE FROM obsidian_fts WHERE doc_id = :doc_id"), {"doc_id": doc_id})
    db.execute(
        text(
            "INSERT INTO obsidian_fts (doc_id, title, tags, body) "
            "VALUES (:doc_id, :title, :tags, :body)"
        ),
        {
            "doc_id": doc_id,
            "title": title,
            "tags": " ".join(tags),
            "body": body,
        },
    )


def delete_obsidian_fts(db: Session, doc_id: str) -> None:
    db.execute(text("DELETE FROM obsidian_fts WHERE doc_id = :doc_id"), {"doc_id": doc_id})
