"""Daily Cockpit API: Morning Brief & 3-minute Evening Review."""

from __future__ import annotations

import asyncio
import json
import os

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.brief_engine import (
    generate_morning_brief,
    submit_evening_review,
    today_date_str,
)
from app.core.invest_engine import sync_market_news
from app.core.sanitizer import SensitiveContentError
from app.db.database import get_db
from app.db.models import DailyBrief
from app.schemas import DailyBriefResponse, EveningReviewRequest

router = APIRouter(
    prefix="/api/v1/brief",
    tags=["brief"],
    dependencies=[Depends(require_auth)],
)


def _to_response(row: DailyBrief) -> DailyBriefResponse:
    morning = {}
    if row.morning_brief_json:
        try:
            morning = json.loads(row.morning_brief_json)
        except json.JSONDecodeError:
            morning = {}
    return DailyBriefResponse(
        date=row.date,
        morning_brief=morning,
        evening_review_md=row.evening_review_md,
        obsidian_note_id=row.obsidian_note_id,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


@router.get("/today", response_model=DailyBriefResponse)
def get_today_brief(
    refresh: bool = Query(default=True),
    db: Session = Depends(get_db),
) -> DailyBriefResponse:
    date_str = today_date_str()
    row = db.get(DailyBrief, date_str)
    if row is None or refresh or not row.morning_brief_json:
        row = generate_morning_brief(db, target_date=date_str)
    return _to_response(row)


@router.post("/morning/refresh", response_model=DailyBriefResponse)
async def refresh_morning_brief(db: Session = Depends(get_db)) -> DailyBriefResponse:
    # Best-effort live market news sync so clicking Refresh pulls fresh catalysts
    if not os.environ.get("PYTEST_CURRENT_TEST"):
        try:
            await asyncio.wait_for(
                sync_market_news(db, sources=["cls", "eastmoney", "ths"], limit=10),
                timeout=5.0,
            )
        except Exception:
            pass
    row = generate_morning_brief(db)
    await event_hub.broadcast("brief.updated", {"date": row.date})
    return _to_response(row)


@router.post("/evening", response_model=DailyBriefResponse)
async def create_evening_review(
    payload: EveningReviewRequest,
    db: Session = Depends(get_db),
) -> DailyBriefResponse:
    try:
        row = submit_evening_review(db, payload)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    await event_hub.broadcast("brief.updated", {"date": row.date, "review_saved": True})
    return _to_response(row)


@router.get("/history", response_model=list[DailyBriefResponse])
def list_brief_history(
    limit: int = Query(default=14, ge=1, le=90),
    db: Session = Depends(get_db),
) -> list[DailyBriefResponse]:
    rows = db.scalars(select(DailyBrief).order_by(DailyBrief.date.desc()).limit(limit)).all()
    return [_to_response(r) for r in rows]
