"""Lightweight Embedding Client & RRF Hybrid Search (FTS5 + Cosine Vector) for v0.2.0."""

from __future__ import annotations

import array
import hashlib
import json
import logging
import math
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.core.ids import new_ulid, utc_now_iso
from app.core.llm_client import _build_async_client, _is_local_url, get_provider_api_key
from app.core.url_guard import validate_outbound_url
from app.db.models import (
    LlmProvider,
    MemoryEpisode,
    MemoryVector,
    ObsidianDoc,
    SystemSetting,
    UserMemory,
)

logger = logging.getLogger("hyperman.embeddings")

_EMBEDDING_SETTING_KEY = "memory_embedding_config"
_RRF_K = 60.0


def pack_vector(vec: list[float]) -> bytes:
    arr = array.array("f", (float(x) for x in vec))
    return arr.tobytes()


def unpack_vector(blob: bytes) -> array.array:
    arr = array.array("f")
    arr.frombytes(blob)
    return arr


def cosine_similarity(a: list[float] | array.array, b: list[float] | array.array) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = 0.0
    na = 0.0
    nb = 0.0
    for x, y in zip(a, b, strict=False):
        dot += x * y
        na += x * x
        nb += y * y
    denom = math.sqrt(na) * math.sqrt(nb)
    return (dot / denom) if denom > 1e-12 else 0.0


def get_embedding_config(db: Session) -> dict[str, Any]:
    row = db.get(SystemSetting, _EMBEDDING_SETTING_KEY)
    cfg = {"enabled": False, "provider_id": None, "model": None}
    if row and row.value:
        try:
            parsed = json.loads(row.value)
            if isinstance(parsed, dict):
                cfg["enabled"] = bool(parsed.get("enabled", False))
                cfg["provider_id"] = str(parsed.get("provider_id") or "").strip() or None
                cfg["model"] = str(parsed.get("model") or "").strip() or None
        except json.JSONDecodeError:
            pass
    vec_count = db.scalar(select(func.count()).select_from(MemoryVector)) or 0
    cfg["indexed_vectors"] = int(vec_count)
    return cfg


def save_embedding_config(
    db: Session,
    *,
    enabled: bool,
    provider_id: str | None = None,
    model: str | None = None,
) -> dict[str, Any]:
    clean_prov = (provider_id or "").strip() or None
    clean_model = (model or "").strip() or None
    payload = {
        "enabled": bool(enabled),
        "provider_id": clean_prov,
        "model": clean_model,
    }
    now = utc_now_iso()
    encoded = json.dumps(payload, ensure_ascii=False)
    row = db.get(SystemSetting, _EMBEDDING_SETTING_KEY)
    if row:
        row.value = encoded
        row.updated_at = now
    else:
        db.add(SystemSetting(key=_EMBEDDING_SETTING_KEY, value=encoded, updated_at=now))
    db.commit()
    return get_embedding_config(db)


async def request_embedding_vector(
    *,
    protocol: str,
    base_url: str,
    api_key: str,
    model: str,
    input_text: str,
    extra: dict[str, Any] | None = None,
) -> list[float] | None:
    """Call OpenAI-compatible /embeddings or Gemini :embedContent to obtain a float vector."""
    clean_text = input_text.strip()[:4000]
    if not clean_text:
        return None
    validate_outbound_url(base_url, allow_private=True)
    extra_headers: dict[str, str] = {}
    if isinstance(extra, dict) and isinstance(extra.get("headers"), dict):
        extra_headers = {str(k): str(v) for k, v in extra["headers"].items()}

    try:
        async with _build_async_client(base_url, timeout=20.0) as client:
            if protocol == "gemini":
                clean = base_url.rstrip("/")
                if not clean.endswith(("/v1", "/v1beta")):
                    clean = f"{clean}/v1beta"
                clean_model = model.removeprefix("models/")
                url = f"{clean}/models/{clean_model}:embedContent"
                headers = {"Content-Type": "application/json", **extra_headers}
                if api_key:
                    headers["x-goog-api-key"] = api_key
                resp = await client.post(
                    url,
                    headers=headers,
                    json={"content": {"parts": [{"text": clean_text}]}},
                )
                if resp.status_code >= 400:
                    return None
                data = resp.json()
                vals = (data.get("embedding") or {}).get("values")
                return [float(v) for v in vals] if isinstance(vals, list) and vals else None

            # OpenAI-compatible (OpenAI, DeepSeek, Qwen, Ollama /v1/embeddings, Custom)
            clean = base_url.rstrip("/").removesuffix("/chat/completions")
            url = f"{clean}/embeddings"
            headers = {"Content-Type": "application/json", **extra_headers}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            resp = await client.post(
                url,
                headers=headers,
                json={"model": model, "input": clean_text},
            )
            if resp.status_code >= 400:
                return None
            data = resp.json()
            items = data.get("data") or []
            if items and isinstance(items[0], dict) and isinstance(items[0].get("embedding"), list):
                return [float(v) for v in items[0]["embedding"]]
            return None
    except Exception as exc:
        logger.debug("Embedding request failed (%s): %s", model, exc)
        return None


async def fetch_active_embedding(db: Session, text_input: str) -> tuple[list[float], str] | None:
    cfg = get_embedding_config(db)
    if not cfg.get("enabled") or not cfg.get("provider_id") or not cfg.get("model"):
        return None
    prov = db.get(LlmProvider, cfg["provider_id"])
    if prov is None or prov.is_enabled != 1:
        return None
    api_key = get_provider_api_key(prov.id)
    if not api_key and not _is_local_url(prov.base_url):
        return None
    extra = json.loads(prov.extra_json) if prov.extra_json else {}
    vec = await request_embedding_vector(
        protocol=prov.protocol,
        base_url=prov.base_url,
        api_key=api_key,
        model=cfg["model"],
        input_text=text_input,
        extra=extra,
    )
    if not vec:
        return None
    return vec, cfg["model"]


async def upsert_entity_vector(
    db: Session,
    *,
    entity_type: str,
    entity_id: str,
    text_content: str,
) -> bool:
    clean = text_content.strip()
    if not clean:
        return False
    cfg = get_embedding_config(db)
    if not cfg.get("enabled") or not cfg.get("model"):
        return False
    content_hash = hashlib.sha256(clean.encode("utf-8")).hexdigest()[:32]
    existing = db.scalar(
        select(MemoryVector).where(
            MemoryVector.entity_type == entity_type,
            MemoryVector.entity_id == entity_id,
            MemoryVector.model == cfg["model"],
        )
    )
    if existing and existing.content_hash == content_hash:
        return True

    fetched = await fetch_active_embedding(db, clean)
    if fetched is None:
        return False
    vec, model_name = fetched
    blob = pack_vector(vec)
    now = utc_now_iso()
    if existing:
        existing.dim = len(vec)
        existing.vector_blob = blob
        existing.content_hash = content_hash
        existing.updated_at = now
    else:
        db.add(
            MemoryVector(
                id=new_ulid("vec"),
                entity_type=entity_type,
                entity_id=entity_id,
                model=model_name,
                dim=len(vec),
                vector_blob=blob,
                content_hash=content_hash,
                updated_at=now,
            )
        )
    db.commit()
    return True


def _load_entity_card(
    db: Session, entity_type: str, entity_id: str
) -> tuple[str, str, dict[str, Any]] | None:
    if entity_type == "memory":
        m = db.get(UserMemory, entity_id)
        if m is None:
            return None
        return (
            f"[{m.category}] 长期记忆",
            m.content[:260],
            {"category": m.category, "importance": m.importance, "pinned": bool(m.pinned)},
        )
    if entity_type == "episode":
        ep = db.get(MemoryEpisode, entity_id)
        if ep is None:
            return None
        return (
            ep.title,
            ep.summary[:260],
            {"period_date": ep.period_date, "source_conv_id": ep.source_conv_id},
        )
    if entity_type == "obsidian":
        doc = db.get(ObsidianDoc, entity_id)
        if doc is None:
            return None
        snippet = doc.rel_path
        try:
            row = db.execute(
                text("SELECT body FROM obsidian_fts WHERE doc_id = :did LIMIT 1"),
                {"did": doc.id},
            ).fetchone()
            if row and row[0]:
                snippet = str(row[0]).strip().replace("\n", " ")[:320]
        except Exception:
            pass
        return (
            doc.title,
            snippet,
            {"rel_path": doc.rel_path, "doc_type": doc.doc_type, "doc_id": doc.id},
        )
    return None


def _fts_candidates(
    db: Session,
    query: str,
    entity_types: tuple[str, ...],
    per_type_limit: int = 15,
) -> list[tuple[str, str]]:
    """Return ordered list of (entity_type, entity_id) matches from FTS5 + LIKE fallback."""
    hits: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()
    like_pat = f"%{query}%"

    def _add(et: str, eid: str) -> None:
        key = (et, eid)
        if key not in seen:
            seen.add(key)
            hits.append(key)

    if "memory" in entity_types:
        try:
            for r in db.execute(
                text("SELECT memory_id FROM memory_fts WHERE memory_fts MATCH :q LIMIT :lim"),
                {"q": query, "lim": per_type_limit},
            ).fetchall():
                _add("memory", str(r[0]))
        except Exception:
            pass
        for m in db.scalars(
            select(UserMemory)
            .where(UserMemory.content.ilike(like_pat) | UserMemory.tags_json.ilike(like_pat))
            .order_by(UserMemory.pinned.desc(), UserMemory.importance.desc())
            .limit(per_type_limit)
        ).all():
            _add("memory", m.id)

    if "episode" in entity_types:
        try:
            for r in db.execute(
                text("SELECT episode_id FROM episode_fts WHERE episode_fts MATCH :q LIMIT :lim"),
                {"q": query, "lim": per_type_limit},
            ).fetchall():
                _add("episode", str(r[0]))
        except Exception:
            pass
        for ep in db.scalars(
            select(MemoryEpisode)
            .where(MemoryEpisode.title.ilike(like_pat) | MemoryEpisode.summary.ilike(like_pat))
            .order_by(MemoryEpisode.period_date.desc(), MemoryEpisode.id.desc())
            .limit(per_type_limit)
        ).all():
            _add("episode", ep.id)

    if "obsidian" in entity_types:
        try:
            for r in db.execute(
                text("SELECT doc_id FROM obsidian_fts WHERE obsidian_fts MATCH :q LIMIT :lim"),
                {"q": query, "lim": per_type_limit},
            ).fetchall():
                _add("obsidian", str(r[0]))
        except Exception:
            pass
        for d in db.scalars(
            select(ObsidianDoc)
            .where(ObsidianDoc.title.ilike(like_pat) | ObsidianDoc.rel_path.ilike(like_pat))
            .order_by(ObsidianDoc.updated_at.desc())
            .limit(per_type_limit)
        ).all():
            _add("obsidian", d.id)

    return hits


async def hybrid_search_knowledge(
    db: Session,
    query: str,
    *,
    entity_types: tuple[str, ...] = ("memory", "episode", "obsidian"),
    limit: int = 10,
) -> dict[str, Any]:
    """Combine FTS5/LIKE hits with optional cosine vector similarity via RRF."""
    clean_q = query.strip()
    if not clean_q:
        return {"query": "", "used_vector": False, "results": []}

    fts_hits = _fts_candidates(db, clean_q, entity_types, per_type_limit=max(limit, 12))
    fts_ranks: dict[tuple[str, str], int] = {
        key: idx + 1 for idx, key in enumerate(fts_hits)
    }

    vec_ranks: dict[tuple[str, str], int] = {}
    used_vector = False
    fetched = await fetch_active_embedding(db, clean_q)
    if fetched is not None:
        q_vec, model_name = fetched
        vec_rows = db.scalars(
            select(MemoryVector).where(
                MemoryVector.model == model_name,
                MemoryVector.entity_type.in_(list(entity_types)),
            )
        ).all()
        scored_vecs: list[tuple[float, tuple[str, str]]] = []
        for vr in vec_rows:
            if vr.dim != len(q_vec):
                continue
            sim = cosine_similarity(q_vec, unpack_vector(vr.vector_blob))
            if sim > 0.15:
                scored_vecs.append((sim, (vr.entity_type, vr.entity_id)))
        if scored_vecs:
            used_vector = True
            scored_vecs.sort(key=lambda x: x[0], reverse=True)
            for idx, (_sim, key) in enumerate(scored_vecs[: max(limit * 2, 20)]):
                vec_ranks[key] = idx + 1

    all_keys = set(fts_ranks.keys()) | set(vec_ranks.keys())
    ranked: list[tuple[float, str, tuple[str, str]]] = []
    for key in all_keys:
        score = 0.0
        in_fts = key in fts_ranks
        in_vec = key in vec_ranks
        if in_fts:
            score += 1.0 / (_RRF_K + fts_ranks[key])
        if in_vec:
            score += 1.0 / (_RRF_K + vec_ranks[key])
        mode = "hybrid" if (in_fts and in_vec) else ("vector" if in_vec else "fts")
        ranked.append((score, mode, key))

    ranked.sort(key=lambda x: x[0], reverse=True)
    results: list[dict[str, Any]] = []
    for score, mode, (et, eid) in ranked[:limit]:
        card = _load_entity_card(db, et, eid)
        if card is None:
            continue
        title, snippet, meta = card
        results.append(
            {
                "entity_type": et,
                "entity_id": eid,
                "title": title,
                "snippet": snippet,
                "score": round(score, 6),
                "retrieval_mode": mode,
                "meta": meta,
            }
        )

    return {
        "query": clean_q,
        "used_vector": used_vector,
        "results": results,
    }


async def reindex_obsidian_vectors(db: Session, *, limit: int = 200) -> int:
    """Compute or refresh embeddings for indexed Knowledge Notes (ObsidianDoc)."""
    cfg = get_embedding_config(db)
    if not cfg.get("enabled") or not cfg.get("model"):
        return 0
    docs = db.scalars(
        select(ObsidianDoc).order_by(ObsidianDoc.updated_at.desc()).limit(limit)
    ).all()
    indexed = 0
    for doc in docs:
        body_text = ""
        try:
            row = db.execute(
                text("SELECT body FROM obsidian_fts WHERE doc_id = :did LIMIT 1"),
                {"did": doc.id},
            ).fetchone()
            if row and row[0]:
                body_text = str(row[0])
        except Exception:
            body_text = ""
        combined = f"{doc.title}\n{body_text}".strip()[:4000]
        if combined and await upsert_entity_vector(
            db, entity_type="obsidian", entity_id=doc.id, text_content=combined
        ):
            indexed += 1
    return indexed
