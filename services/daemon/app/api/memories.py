"""Long-Term Personal Memory REST API (v0.2.0 Milestone 2)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.embeddings import (
    get_embedding_config,
    hybrid_search_knowledge,
    save_embedding_config,
    upsert_entity_vector,
)
from app.core.memory_engine import (
    create_episode,
    create_memory,
    delete_episode,
    delete_memory,
    episode_to_dict,
    list_episodes,
    list_memories,
    memory_to_dict,
    sync_memories_to_obsidian,
    update_memory,
)
from app.core.sanitizer import SensitiveContentError
from app.db.database import get_db
from app.schemas import (
    EmbeddingConfigPayload,
    EmbeddingConfigResponse,
    HybridSearchResponse,
    MemoryEpisodeCreate,
    MemoryEpisodeResponse,
    MemorySyncResponse,
    UserMemoryCreate,
    UserMemoryResponse,
    UserMemoryUpdate,
)

router = APIRouter(
    prefix="/api/v1/memories",
    tags=["memories"],
    dependencies=[Depends(require_auth)],
)


@router.get("", response_model=list[UserMemoryResponse])
def get_memories(
    category: str | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=200),
    db: Session = Depends(get_db),
) -> list[UserMemoryResponse]:
    rows = list_memories(db, category=category, query=q, limit=limit, touch_access=False)
    return [UserMemoryResponse(**memory_to_dict(m)) for m in rows]


@router.post("", response_model=UserMemoryResponse, status_code=status.HTTP_201_CREATED)
async def create_memory_endpoint(
    payload: UserMemoryCreate,
    db: Session = Depends(get_db),
) -> UserMemoryResponse:
    try:
        mem, _created = create_memory(
            db,
            content=payload.content,
            category=payload.category,
            tags=payload.tags,
            importance=payload.importance,
            pinned=payload.pinned,
            source_conv_id=payload.source_conv_id,
        )
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    await upsert_entity_vector(
        db, entity_type="memory", entity_id=mem.id, text_content=mem.content
    )
    await event_hub.broadcast("memories.updated", {"action": "created", "id": mem.id})
    return UserMemoryResponse(**memory_to_dict(mem))


@router.patch("/{memory_id}", response_model=UserMemoryResponse)
async def update_memory_endpoint(
    memory_id: str,
    payload: UserMemoryUpdate,
    db: Session = Depends(get_db),
) -> UserMemoryResponse:
    try:
        mem = update_memory(
            db,
            memory_id,
            category=payload.category,
            content=payload.content,
            tags=payload.tags,
            importance=payload.importance,
            pinned=payload.pinned,
        )
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    if mem is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory not found")

    await event_hub.broadcast("memories.updated", {"action": "updated", "id": mem.id})
    return UserMemoryResponse(**memory_to_dict(mem))


@router.delete("/{memory_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_memory_endpoint(memory_id: str, db: Session = Depends(get_db)) -> None:
    deleted = delete_memory(db, memory_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory not found")
    await event_hub.broadcast("memories.updated", {"action": "deleted", "id": memory_id})


@router.post("/sync-obsidian", response_model=MemorySyncResponse)
async def sync_memories_obsidian_endpoint(db: Session = Depends(get_db)) -> MemorySyncResponse:
    try:
        doc, count = sync_memories_to_obsidian(db)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    await event_hub.broadcast("obsidian.changed", {"action": "updated", "doc_id": doc.id})
    return MemorySyncResponse(
        ok=True,
        rel_path=doc.rel_path,
        doc_id=doc.id,
        memory_count=count,
    )


# --- Milestone 3: Episodic Memory & Hybrid Semantic Retrieval ---


@router.get("/episodes", response_model=list[MemoryEpisodeResponse])
def get_episodes(
    q: str | None = Query(default=None),
    limit: int = Query(default=30, ge=1, le=100),
    db: Session = Depends(get_db),
) -> list[MemoryEpisodeResponse]:
    rows = list_episodes(db, query=q, limit=limit)
    return [MemoryEpisodeResponse(**episode_to_dict(ep)) for ep in rows]


@router.post("/episodes", response_model=MemoryEpisodeResponse, status_code=status.HTTP_201_CREATED)
async def create_episode_endpoint(
    payload: MemoryEpisodeCreate,
    db: Session = Depends(get_db),
) -> MemoryEpisodeResponse:
    try:
        ep = create_episode(
            db,
            title=payload.title,
            summary=payload.summary,
            decisions=payload.decisions,
            open_items=payload.open_items,
            tags=payload.tags,
            source_conv_id=payload.source_conv_id,
            period_date=payload.period_date,
        )
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    await upsert_entity_vector(
        db, entity_type="episode", entity_id=ep.id, text_content=f"{ep.title}\n{ep.summary}"
    )
    await event_hub.broadcast("memories.updated", {"action": "episode_created", "id": ep.id})
    return MemoryEpisodeResponse(**episode_to_dict(ep))


@router.delete("/episodes/{episode_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_episode_endpoint(episode_id: str, db: Session = Depends(get_db)) -> None:
    if not delete_episode(db, episode_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Episode not found")
    await event_hub.broadcast("memories.updated", {"action": "episode_deleted", "id": episode_id})


@router.get("/embedding-config", response_model=EmbeddingConfigResponse)
def get_embedding_config_endpoint(db: Session = Depends(get_db)) -> EmbeddingConfigResponse:
    return EmbeddingConfigResponse(**get_embedding_config(db))


@router.put("/embedding-config", response_model=EmbeddingConfigResponse)
def update_embedding_config_endpoint(
    payload: EmbeddingConfigPayload,
    db: Session = Depends(get_db),
) -> EmbeddingConfigResponse:
    cfg = save_embedding_config(
        db,
        enabled=payload.enabled,
        provider_id=payload.provider_id,
        model=payload.model,
    )
    return EmbeddingConfigResponse(**cfg)


@router.post("/reindex-vectors")
async def reindex_vectors_endpoint(db: Session = Depends(get_db)) -> dict[str, int]:
    indexed = 0
    for m in list_memories(db, limit=200):
        if await upsert_entity_vector(
            db, entity_type="memory", entity_id=m.id, text_content=m.content
        ):
            indexed += 1
    for ep in list_episodes(db, limit=100):
        if await upsert_entity_vector(
            db, entity_type="episode", entity_id=ep.id, text_content=f"{ep.title}\n{ep.summary}"
        ):
            indexed += 1
    return {"indexed": indexed}


@router.get("/hybrid-search", response_model=HybridSearchResponse)
async def hybrid_search_endpoint(
    q: str = Query(min_length=1),
    limit: int = Query(default=10, ge=1, le=30),
    db: Session = Depends(get_db),
) -> HybridSearchResponse:
    res = await hybrid_search_knowledge(db, q, limit=limit)
    return HybridSearchResponse(**res)
