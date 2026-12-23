"""Web Search configuration & live test endpoints (v0.3.0 P0-2)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.web_research import (
    get_public_web_search_config,
    run_web_search,
    save_web_search_config,
)
from app.db.database import get_db
from app.schemas import WebSearchConfigResponse, WebSearchConfigUpdate, WebSearchTestRequest

router = APIRouter(
    prefix="/api/v1/web-search",
    tags=["web-search"],
    dependencies=[Depends(require_auth)],
)


@router.get("/config", response_model=WebSearchConfigResponse)
def get_web_search_config(db: Session = Depends(get_db)) -> WebSearchConfigResponse:
    return WebSearchConfigResponse(**get_public_web_search_config(db))


@router.put("/config", response_model=WebSearchConfigResponse)
async def update_web_search_config(
    payload: WebSearchConfigUpdate,
    db: Session = Depends(get_db),
) -> WebSearchConfigResponse:
    try:
        updated = save_web_search_config(
            db,
            provider=payload.provider,
            searxng_url=payload.searxng_url,
            max_results=payload.max_results,
            fetch_timeout_s=payload.fetch_timeout_s,
            max_page_chars=payload.max_page_chars,
            api_keys=payload.api_keys,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    await event_hub.broadcast("settings.updated", {"scope": "web_search"})
    return WebSearchConfigResponse(**updated)


@router.post("/test")
async def test_web_search(
    payload: WebSearchTestRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return await run_web_search(
        db,
        payload.query,
        max_results=payload.max_results,
        provider_override=payload.provider,
    )
