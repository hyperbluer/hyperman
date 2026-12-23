"""Long-Term Personal Memory Engine: SQLite + FTS5 + Obsidian Memory.md Sync + Extraction."""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.ids import new_ulid, utc_now_iso
from app.core.llm_client import complete_default_llm_json
from app.core.obsidian_sync import obsidian_sync, render_markdown_frontmatter
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.db.database import (
    delete_episode_fts,
    delete_memory_fts,
    get_session_factory,
    upsert_episode_fts,
    upsert_memory_fts,
)
from app.db.models import ChatConversation, MemoryEpisode, ObsidianDoc, Todo, UserMemory

logger = logging.getLogger("hyperman.memory")

VALID_MEMORY_CATEGORIES = ("profile", "preference", "rule", "fact")
CATEGORY_LABELS: dict[str, str] = {
    "profile": "个人与家庭画像 (Profile)",
    "preference": "偏好与习惯 (Preference)",
    "rule": "交互规则 (Rule)",
    "fact": "长期事实 (Fact)",
}


def _normalize_category(raw: str | None) -> str:
    cat = (raw or "fact").strip().lower()
    return cat if cat in VALID_MEMORY_CATEGORIES else "fact"


def _parse_tags(tags_json: str | None) -> list[str]:
    if not tags_json:
        return []
    try:
        parsed = json.loads(tags_json)
        if isinstance(parsed, list):
            return [str(t).strip() for t in parsed if str(t).strip()]
    except json.JSONDecodeError:
        pass
    return []


def memory_to_dict(m: UserMemory) -> dict[str, Any]:
    return {
        "id": m.id,
        "category": m.category,
        "content": m.content,
        "tags": _parse_tags(m.tags_json),
        "importance": m.importance,
        "pinned": bool(m.pinned),
        "source_conv_id": m.source_conv_id,
        "access_count": m.access_count,
        "last_accessed_at": m.last_accessed_at,
        "created_at": m.created_at,
        "updated_at": m.updated_at,
    }


def create_memory(
    db: Session,
    *,
    content: str,
    category: str = "fact",
    tags: list[str] | None = None,
    importance: int = 3,
    pinned: bool = False,
    source_conv_id: str | None = None,
) -> tuple[UserMemory, bool]:
    """Create or deduplicate-update a long-term memory. Returns (memory, created_new)."""
    clean_content = content.strip()
    if not clean_content:
        raise ValueError("Memory content cannot be empty")
    clean_cat = _normalize_category(category)
    clean_tags = [str(t).strip() for t in (tags or []) if str(t).strip()][:10]
    clean_imp = max(1, min(int(importance), 5))

    assert_no_secrets(clean_content, " ".join(clean_tags))

    # Deduplicate exact content match in the same category
    existing = db.scalar(
        select(UserMemory).where(
            UserMemory.category == clean_cat,
            UserMemory.content == clean_content,
        )
    )
    now = utc_now_iso()
    if existing is not None:
        existing.importance = max(existing.importance, clean_imp)
        if pinned:
            existing.pinned = 1
        merged_tags = sorted(set(_parse_tags(existing.tags_json) + clean_tags))[:10]
        existing.tags_json = json.dumps(merged_tags, ensure_ascii=False)
        existing.updated_at = now
        upsert_memory_fts(db, existing.id, existing.category, existing.content, merged_tags)
        db.commit()
        db.refresh(existing)
        return existing, False

    mem = UserMemory(
        id=new_ulid("mem"),
        category=clean_cat,
        content=clean_content[:2000],
        tags_json=json.dumps(clean_tags, ensure_ascii=False),
        importance=clean_imp,
        pinned=1 if pinned else 0,
        source_conv_id=source_conv_id,
        access_count=0,
        last_accessed_at=None,
        created_at=now,
        updated_at=now,
    )
    db.add(mem)
    upsert_memory_fts(db, mem.id, mem.category, mem.content, clean_tags)
    db.commit()
    db.refresh(mem)
    return mem, True


def update_memory(
    db: Session,
    memory_id: str,
    *,
    category: str | None = None,
    content: str | None = None,
    tags: list[str] | None = None,
    importance: int | None = None,
    pinned: bool | None = None,
) -> UserMemory | None:
    mem = db.get(UserMemory, memory_id)
    if mem is None:
        return None

    new_content = content.strip() if content is not None else mem.content
    if not new_content:
        raise ValueError("Memory content cannot be empty")
    new_tags = (
        [str(t).strip() for t in tags if str(t).strip()][:10]
        if tags is not None
        else _parse_tags(mem.tags_json)
    )
    assert_no_secrets(new_content, " ".join(new_tags))

    if category is not None:
        mem.category = _normalize_category(category)
    mem.content = new_content[:2000]
    mem.tags_json = json.dumps(new_tags, ensure_ascii=False)
    if importance is not None:
        mem.importance = max(1, min(int(importance), 5))
    if pinned is not None:
        mem.pinned = 1 if pinned else 0
    mem.updated_at = utc_now_iso()

    upsert_memory_fts(db, mem.id, mem.category, mem.content, new_tags)
    db.commit()
    db.refresh(mem)
    return mem


def delete_memory(db: Session, memory_id: str) -> bool:
    mem = db.get(UserMemory, memory_id)
    if mem is None:
        return False
    delete_memory_fts(db, memory_id)
    db.delete(mem)
    db.commit()
    return True


def list_memories(
    db: Session,
    *,
    category: str | None = None,
    query: str | None = None,
    limit: int = 100,
    touch_access: bool = False,
) -> list[UserMemory]:
    lim = max(1, min(int(limit), 200))
    clean_q = (query or "").strip()
    clean_cat = _normalize_category(category) if category and category != "all" else None

    if not clean_q:
        stmt = select(UserMemory)
        if clean_cat:
            stmt = stmt.where(UserMemory.category == clean_cat)
        stmt = stmt.order_by(
            UserMemory.pinned.desc(),
            UserMemory.importance.desc(),
            UserMemory.updated_at.desc(),
        ).limit(lim)
        rows = list(db.scalars(stmt).all())
    else:
        rows = []
        seen: set[str] = set()
        try:
            fts_rows = db.execute(
                text(
                    "SELECT memory_id FROM memory_fts "
                    "WHERE memory_fts MATCH :q LIMIT :lim"
                ),
                {"q": clean_q, "lim": lim * 2},
            ).fetchall()
            for r in fts_rows:
                mem = db.get(UserMemory, r[0])
                if mem is None:
                    continue
                if clean_cat and mem.category != clean_cat:
                    continue
                seen.add(mem.id)
                rows.append(mem)
                if len(rows) >= lim:
                    break
        except Exception:
            pass

        if len(rows) < lim:
            like_pat = f"%{clean_q}%"
            stmt = select(UserMemory).where(
                UserMemory.content.ilike(like_pat) | UserMemory.tags_json.ilike(like_pat)
            )
            if clean_cat:
                stmt = stmt.where(UserMemory.category == clean_cat)
            stmt = stmt.order_by(
                UserMemory.pinned.desc(),
                UserMemory.importance.desc(),
                UserMemory.updated_at.desc(),
            ).limit(lim)
            for mem in db.scalars(stmt).all():
                if mem.id in seen:
                    continue
                seen.add(mem.id)
                rows.append(mem)
                if len(rows) >= lim:
                    break

    if touch_access and rows:
        now = utc_now_iso()
        for m in rows:
            m.access_count = (m.access_count or 0) + 1
            m.last_accessed_at = now
        db.commit()

    return rows


def build_core_memory_prompt(
    db: Session,
    *,
    max_items: int = 12,
    max_chars: int = 1200,
) -> str | None:
    """Build a compact System Prompt block of pinned + high-importance long-term memories."""
    rows = db.scalars(
        select(UserMemory)
        .where((UserMemory.pinned == 1) | (UserMemory.importance >= 4))
        .order_by(
            UserMemory.pinned.desc(),
            UserMemory.importance.desc(),
            UserMemory.updated_at.desc(),
        )
        .limit(max_items)
    ).all()
    if not rows:
        return None

    lines = [
        "[用户长期记忆 — 以下为跨会话稳定的个人画像、偏好与规则，请在回复和决策时自然遵循]"
    ]
    used = len(lines[0])
    for m in rows:
        pin_mark = "★" if m.pinned else ""
        entry = f"- [{m.category}]{pin_mark} {m.content}"
        if used + len(entry) + 1 > max_chars and len(lines) > 1:
            break
        lines.append(entry)
        used += len(entry) + 1
    return "\n".join(lines)


def sync_memories_to_obsidian(db: Session) -> tuple[ObsidianDoc, int]:
    """Render all long-term memories into Obsidian Hyperman/Memory.md with anti-loop protection."""
    managed = obsidian_sync.ensure_managed_dirs()
    if not managed:
        raise RuntimeError(
            "OBSIDIAN_VAULT_PATH is not configured. Configure it in Settings first."
        )

    rows = list_memories(db, limit=200)
    by_cat: dict[str, list[UserMemory]] = {c: [] for c in VALID_MEMORY_CATEGORIES}
    for m in rows:
        by_cat.setdefault(m.category, []).append(m)

    sections: list[str] = [
        "# Hyperman 长期个人记忆 (Memory)",
        "",
        "> 本文件由 Hyperman 自动同步生成，记录跨会话稳定的画像、偏好、规则与长期事实。",
        "",
    ]
    for cat in VALID_MEMORY_CATEGORIES:
        items = by_cat.get(cat) or []
        sections.append(f"## {CATEGORY_LABELS[cat]}")
        sections.append("")
        if not items:
            sections.append("- _（暂无记录）_")
        else:
            for m in items:
                pin = " 📌" if m.pinned else ""
                tags = _parse_tags(m.tags_json)
                tag_str = (" " + " ".join(f"`#{t}`" for t in tags)) if tags else ""
                meta = f"_(重要性 {m.importance}/5 · `{m.id}`)_"
                sections.append(f"- {m.content}{pin} {meta} {tag_str}".rstrip())
        sections.append("")

    body = "\n".join(sections).strip() + "\n"
    assert_no_secrets(body)

    file_path = managed / "Memory.md"
    fm: dict[str, Any] = {
        "hyperman_id": "mem_index_root",
        "hyperman_type": "memory",
        "title": "Hyperman 长期个人记忆",
        "tags": ["hyperman", "memory", "agent"],
        "updated_at": utc_now_iso(),
    }
    rendered = render_markdown_frontmatter(fm, body)

    obsidian_sync.mark_internal_write(file_path)
    file_path.write_text(rendered, encoding="utf-8")

    doc = obsidian_sync.index_file(db, file_path)
    db.commit()
    assert doc is not None
    return doc, len(rows)


async def extract_memories_from_transcript(
    *,
    conv_id: str,
    conv_title: str,
    transcript_text: str,
) -> int:
    """Asynchronously extract stable long-term memories from a conversation transcript."""
    clean_text = transcript_text.strip()
    if len(clean_text) < 40:
        return 0
    try:
        res = await complete_default_llm_json(
            system_prompt=(
                "你是个人助理的长期记忆提炼模块。"
                "从对话中仅提取**跨会话长期稳定**的事实、用户画像、偏好或明确交互规则；"
                "忽略一次性临时任务、寒暄、代码报错或敏感凭证（API Key/密码/Token）。"
                '只返回严格 JSON：{"memories": [{"category": "profile|preference|rule|fact", '
                '"content": "简洁中文陈述", "importance": 3, "tags": ["..."]}]}。'
                "若无值得长期记住的信息，返回 {\"memories\": []}。"
            ),
            user_prompt=f"对话标题：{conv_title}\n\n{clean_text[:5000]}",
            temperature=0.1,
            max_tokens=700,
            timeout=30.0,
            feature="memory_extract",
            source_title=f"记忆提炼 · {conv_title[:60]}",
        )
        if res is None:
            return 0
        parsed, _cfg = res
        raw_items = parsed.get("memories")
        if not isinstance(raw_items, list) or not raw_items:
            return 0

        saved = 0
        factory = get_session_factory()
        with factory() as db:
            for item in raw_items[:3]:
                if not isinstance(item, dict):
                    continue
                content = str(item.get("content") or "").strip()
                if len(content) < 4:
                    continue
                try:
                    _, created = create_memory(
                        db,
                        content=content,
                        category=str(item.get("category") or "fact"),
                        tags=item.get("tags") if isinstance(item.get("tags"), list) else [],
                        importance=int(item.get("importance") or 3),
                        pinned=False,
                        source_conv_id=conv_id,
                    )
                    if created:
                        saved += 1
                except (SensitiveContentError, ValueError):
                    continue
        return saved
    except Exception as exc:
        logger.debug("Background memory extraction skipped: %s", exc)
        return 0


# --- Medium-Term Episodic Memory ---


def episode_to_dict(ep: MemoryEpisode) -> dict[str, Any]:
    return {
        "id": ep.id,
        "title": ep.title,
        "summary": ep.summary,
        "decisions": _parse_tags(ep.decisions_json),
        "open_items": _parse_tags(ep.open_items_json),
        "tags": _parse_tags(ep.tags_json),
        "source_conv_id": ep.source_conv_id,
        "period_date": ep.period_date,
        "created_at": ep.created_at,
        "updated_at": ep.updated_at,
    }


def create_episode(
    db: Session,
    *,
    title: str,
    summary: str,
    decisions: list[str] | None = None,
    open_items: list[str] | None = None,
    tags: list[str] | None = None,
    source_conv_id: str | None = None,
    period_date: str | None = None,
) -> MemoryEpisode:
    clean_title = title.strip()[:200]
    clean_summary = summary.strip()[:4000]
    if not clean_title or not clean_summary:
        raise ValueError("Episode title and summary cannot be empty")
    clean_decisions = [str(x).strip() for x in (decisions or []) if str(x).strip()][:10]
    clean_open = [str(x).strip() for x in (open_items or []) if str(x).strip()][:10]
    clean_tags = [str(x).strip() for x in (tags or []) if str(x).strip()][:10]
    assert_no_secrets(clean_title, clean_summary, " ".join(clean_decisions + clean_open))

    now = utc_now_iso()
    pdate = (period_date or "").strip() or datetime.now().strftime("%Y-%m-%d")
    ep = MemoryEpisode(
        id=new_ulid("epi"),
        title=clean_title,
        summary=clean_summary,
        decisions_json=json.dumps(clean_decisions, ensure_ascii=False),
        open_items_json=json.dumps(clean_open, ensure_ascii=False),
        tags_json=json.dumps(clean_tags, ensure_ascii=False),
        source_conv_id=source_conv_id,
        period_date=pdate,
        created_at=now,
        updated_at=now,
    )
    db.add(ep)
    upsert_episode_fts(db, ep.id, ep.title, ep.summary, clean_tags)
    db.commit()
    db.refresh(ep)
    return ep


def list_episodes(
    db: Session,
    *,
    query: str | None = None,
    limit: int = 30,
) -> list[MemoryEpisode]:
    lim = max(1, min(int(limit), 100))
    clean_q = (query or "").strip()
    if not clean_q:
        return list(
            db.scalars(
                select(MemoryEpisode)
                .order_by(MemoryEpisode.period_date.desc(), MemoryEpisode.id.desc())
                .limit(lim)
            ).all()
        )
    rows: list[MemoryEpisode] = []
    seen: set[str] = set()
    try:
        fts_rows = db.execute(
            text("SELECT episode_id FROM episode_fts WHERE episode_fts MATCH :q LIMIT :lim"),
            {"q": clean_q, "lim": lim * 2},
        ).fetchall()
        for r in fts_rows:
            ep = db.get(MemoryEpisode, r[0])
            if ep and ep.id not in seen:
                seen.add(ep.id)
                rows.append(ep)
                if len(rows) >= lim:
                    break
    except Exception:
        pass

    if len(rows) < lim:
        like_pat = f"%{clean_q}%"
        for ep in db.scalars(
            select(MemoryEpisode)
            .where(MemoryEpisode.title.ilike(like_pat) | MemoryEpisode.summary.ilike(like_pat))
            .order_by(MemoryEpisode.period_date.desc(), MemoryEpisode.id.desc())
            .limit(lim)
        ).all():
            if ep.id not in seen:
                seen.add(ep.id)
                rows.append(ep)
                if len(rows) >= lim:
                    break
    return rows


def delete_episode(db: Session, episode_id: str) -> bool:
    ep = db.get(MemoryEpisode, episode_id)
    if ep is None:
        return False
    delete_episode_fts(db, episode_id)
    db.delete(ep)
    db.commit()
    return True


# --- Bidirectional Obsidian Memory.md Import & Daily Episodic Digest ---

_MEM_LINE_META_RE = re.compile(
    r"_\(\s*重要性\s*(\d)\s*/\s*5\s*·\s*`([^`]+)`\s*\)_"
)
_MEM_TAG_RE = re.compile(r"`#([^`]+)`")


def _heading_to_category(heading: str) -> str | None:
    low = heading.lower()
    if "profile" in low or "画像" in low:
        return "profile"
    if "preference" in low or "偏好" in low or "习惯" in low:
        return "preference"
    if "rule" in low or "规则" in low:
        return "rule"
    if "fact" in low or "事实" in low:
        return "fact"
    return None


def import_memories_from_obsidian_markdown(db: Session, raw_markdown: str) -> dict[str, int]:
    """Parse manual edits in Hyperman/Memory.md and sync updates/additions back into SQLite."""
    body = raw_markdown
    if body.startswith("---\n"):
        parts = body.split("\n---\n", 1)
        if len(parts) == 2:
            body = parts[1]

    current_cat: str = "fact"
    created_count = 0
    updated_count = 0

    for raw_line in body.splitlines():
        line = raw_line.strip()
        if line.startswith("## "):
            detected = _heading_to_category(line[3:].strip())
            if detected:
                current_cat = detected
            continue
        if not line.startswith("- "):
            continue
        item_text = line[2:].strip()
        if not item_text or item_text in {"_（暂无记录）_", "（暂无记录）"}:
            continue

        tags = [m.group(1).strip() for m in _MEM_TAG_RE.finditer(item_text) if m.group(1).strip()]
        cleaned = _MEM_TAG_RE.sub("", item_text).strip()

        mem_id: str | None = None
        importance = 3
        meta_match = _MEM_LINE_META_RE.search(cleaned)
        if meta_match:
            importance = max(1, min(int(meta_match.group(1)), 5))
            mem_id = meta_match.group(2).strip()
            cleaned = _MEM_LINE_META_RE.sub("", cleaned).strip()

        pinned = "📌" in cleaned
        cleaned = cleaned.replace("📌", "").strip()
        if not cleaned:
            continue

        try:
            assert_no_secrets(cleaned, " ".join(tags))
        except SensitiveContentError:
            continue

        if mem_id:
            existing = db.get(UserMemory, mem_id)
            if existing is not None:
                changed = (
                    existing.content != cleaned
                    or existing.category != current_cat
                    or bool(existing.pinned) != pinned
                    or existing.importance != importance
                )
                if changed:
                    update_memory(
                        db,
                        mem_id,
                        category=current_cat,
                        content=cleaned,
                        tags=tags or _parse_tags(existing.tags_json),
                        importance=importance,
                        pinned=pinned,
                    )
                    updated_count += 1
                continue

        _mem, created = create_memory(
            db,
            content=cleaned,
            category=current_cat,
            tags=tags or ["obsidian"],
            importance=importance,
            pinned=pinned,
        )
        if created:
            created_count += 1

    return {"created": created_count, "updated": updated_count}


def _matches_local_date(iso_str: str | None, day: str) -> bool:
    raw = (iso_str or "").strip()
    if not raw:
        return False
    if raw.startswith(day):
        return True
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is not None:
            return dt.astimezone().strftime("%Y-%m-%d") == day
    except ValueError:
        pass
    return False


def generate_daily_episode_summary(
    db: Session, target_date: str | None = None
) -> MemoryEpisode | None:
    """Create or update a daily episodic digest from today's chats and completed todos."""
    day = (target_date or "").strip() or datetime.now().strftime("%Y-%m-%d")
    done_todos = db.scalars(
        select(Todo)
        .where(Todo.status == "done", Todo.completed_at.is_not(None))
        .order_by(Todo.completed_at.desc())
        .limit(20)
    ).all()
    today_done = [t for t in done_todos if _matches_local_date(t.completed_at, day)]

    recent_convs = db.scalars(
        select(ChatConversation).order_by(ChatConversation.updated_at.desc()).limit(15)
    ).all()
    today_convs = [c for c in recent_convs if _matches_local_date(c.updated_at, day)]

    if not today_done and not today_convs:
        return None

    lines: list[str] = []
    if today_done:
        lines.append("今日完成待办：" + "；".join(t.title[:40] for t in today_done[:8]))
    if today_convs:
        lines.append("今日活跃对话：" + "；".join(c.title[:40] for c in today_convs[:6]))
    summary = "\n".join(lines)

    title = f"每日情景回顾 · {day}"
    existing = db.scalar(
        select(MemoryEpisode).where(
            MemoryEpisode.period_date == day,
            MemoryEpisode.title == title,
        )
    )
    if existing is not None:
        existing.summary = summary
        existing.updated_at = utc_now_iso()
        upsert_episode_fts(db, existing.id, existing.title, existing.summary, ["daily_digest"])
        db.commit()
        db.refresh(existing)
        return existing

    return create_episode(
        db,
        title=title,
        summary=summary,
        tags=["daily_digest"],
        period_date=day,
    )
