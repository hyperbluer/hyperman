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
        if "agent_enabled" not in chat_cols:
            conn.execute(
                text(
                    "ALTER TABLE chat_conversations "
                    "ADD COLUMN agent_enabled INTEGER NOT NULL DEFAULT 1"
                )
            )
        if "auto_approve_writes" not in chat_cols:
            conn.execute(
                text(
                    "ALTER TABLE chat_conversations "
                    "ADD COLUMN auto_approve_writes INTEGER NOT NULL DEFAULT 0"
                )
            )

        msg_cols = {
            row[1] for row in conn.execute(text("PRAGMA table_info(chat_messages)")).fetchall()
        }
        if "tool_calls_json" not in msg_cols:
            conn.execute(text("ALTER TABLE chat_messages ADD COLUMN tool_calls_json TEXT"))

        routine_cols = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(agent_routines)")).fetchall()
        }
        if routine_cols and "kind" not in routine_cols:
            conn.execute(
                text(
                    "ALTER TABLE agent_routines "
                    "ADD COLUMN kind VARCHAR(32) NOT NULL DEFAULT 'ai_agent'"
                )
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
        conn.execute(
            text(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
                    memory_id UNINDEXED,
                    category,
                    content,
                    tags,
                    tokenize='unicode61'
                );
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS episode_fts USING fts5(
                    episode_id UNINDEXED,
                    title,
                    summary,
                    tags,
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


def upsert_memory_fts(
    db: Session,
    memory_id: str,
    category: str,
    content: str,
    tags: list[str],
) -> None:
    db.execute(text("DELETE FROM memory_fts WHERE memory_id = :mid"), {"mid": memory_id})
    db.execute(
        text(
            "INSERT INTO memory_fts (memory_id, category, content, tags) "
            "VALUES (:mid, :cat, :content, :tags)"
        ),
        {
            "mid": memory_id,
            "cat": category,
            "content": content,
            "tags": " ".join(tags),
        },
    )


def delete_memory_fts(db: Session, memory_id: str) -> None:
    db.execute(text("DELETE FROM memory_fts WHERE memory_id = :mid"), {"mid": memory_id})


def upsert_episode_fts(
    db: Session,
    episode_id: str,
    title: str,
    summary: str,
    tags: list[str],
) -> None:
    db.execute(text("DELETE FROM episode_fts WHERE episode_id = :eid"), {"eid": episode_id})
    db.execute(
        text(
            "INSERT INTO episode_fts (episode_id, title, summary, tags) "
            "VALUES (:eid, :title, :summary, :tags)"
        ),
        {
            "eid": episode_id,
            "title": title,
            "summary": summary,
            "tags": " ".join(tags),
        },
    )


def delete_episode_fts(db: Session, episode_id: str) -> None:
    db.execute(text("DELETE FROM episode_fts WHERE episode_id = :eid"), {"eid": episode_id})
