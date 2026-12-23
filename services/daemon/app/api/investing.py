"""Investing Assistant API: watchlist assets, quotes, AI catalyst events, trade plans."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.invest_engine import (
    evaluate_price_alerts,
    fetch_asset_profile,
    fetch_quotes_for_assets,
    ingest_invest_event,
    search_invest_symbols,
    suggest_asset_core_thesis,
    sync_market_news,
)
from app.core.linker import delete_linked_reminders, sync_linked_reminder
from app.core.obsidian_sync import obsidian_sync
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.db.database import get_db
from app.db.models import InvestAsset, InvestEvent, InvestPlan
from app.schemas import (
    AlertRule,
    InvestAssetCreate,
    InvestAssetResponse,
    InvestAssetUpdate,
    InvestEventCreate,
    InvestEventPageResponse,
    InvestEventResponse,
    InvestPlanCreate,
    InvestPlanResponse,
    InvestPlanUpdate,
    InvestSearchItem,
    InvestThesisSuggestRequest,
    InvestThesisSuggestResponse,
    QuoteItem,
    StockProfileResponse,
)

router = APIRouter(
    prefix="/api/v1/investing",
    tags=["investing"],
    dependencies=[Depends(require_auth)],
)

_MARKET_ORDER = {
    "CN_A": 0,
    "ETF": 1,
    "FUND": 2,
    "INDEX": 3,
    "SECTOR": 4,
    "HK": 5,
    "US": 6,
    "GOLD": 7,
    "FUTURES": 8,
    "CRYPTO": 9,
}


def _asset_to_response(asset: InvestAsset) -> InvestAssetResponse:
    tags = json.loads(asset.sector_tags or "[]")
    rules = [AlertRule(**r) for r in json.loads(asset.alert_rules_json or "[]")]
    return InvestAssetResponse(
        id=asset.id,
        market=asset.market,
        symbol=asset.symbol,
        name=asset.name,
        group_type=asset.group_type,
        sector_tags=tags,
        core_thesis=asset.core_thesis,
        alert_rules=rules,
        obsidian_note_id=asset.obsidian_note_id,
        sort_order=asset.sort_order,
        created_at=asset.created_at,
        updated_at=asset.updated_at,
    )


def _event_to_response(evt: InvestEvent) -> InvestEventResponse:
    return InvestEventResponse(
        id=evt.id,
        source=evt.source,
        external_id=evt.external_id,
        title=evt.title,
        content=evt.content,
        published_at=evt.published_at,
        matched_asset_ids=json.loads(evt.matched_asset_ids or "[]"),
        sentiment=evt.sentiment,
        relevance_score=evt.relevance_score,
        ai_impact_analysis=evt.ai_impact_analysis,
        notified=bool(evt.notified),
        created_at=evt.created_at,
    )


def _plan_to_response(plan: InvestPlan, asset: InvestAsset | None) -> InvestPlanResponse:
    return InvestPlanResponse(
        id=plan.id,
        asset_id=plan.asset_id,
        asset_symbol=asset.symbol if asset else None,
        asset_name=asset.name if asset else None,
        direction=plan.direction,
        entry_logic=plan.entry_logic,
        catalyst=plan.catalyst,
        stop_loss_rule=plan.stop_loss_rule,
        target_rule=plan.target_rule,
        review_due_at=plan.review_due_at,
        status=plan.status,
        review_note=plan.review_note,
        obsidian_note_id=plan.obsidian_note_id,
        created_at=plan.created_at,
        updated_at=plan.updated_at,
    )


# --- Assets ---
@router.get("/assets", response_model=list[InvestAssetResponse])
def list_assets(
    group_type: str | None = Query(default=None),
    market: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[InvestAssetResponse]:
    stmt = select(InvestAsset)
    if group_type and group_type != "all":
        stmt = stmt.where(InvestAsset.group_type == group_type)
    if market and market != "all":
        stmt = stmt.where(InvestAsset.market == market)
    rows = list(db.scalars(stmt).all())
    # Default A-share first, then sort_order
    rows.sort(key=lambda a: (_MARKET_ORDER.get(a.market, 9), a.sort_order, a.symbol))
    return [_asset_to_response(r) for r in rows]


@router.post("/assets", response_model=InvestAssetResponse, status_code=status.HTTP_201_CREATED)
async def create_asset(
    payload: InvestAssetCreate,
    db: Session = Depends(get_db),
) -> InvestAssetResponse:
    try:
        assert_no_secrets(payload.name, payload.core_thesis)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    now = utc_now_iso()
    asset = InvestAsset(
        id=new_ulid("ast"),
        market=payload.market,
        symbol=payload.symbol.strip().upper(),
        name=payload.name.strip(),
        group_type=payload.group_type,
        sector_tags=json.dumps(payload.sector_tags, ensure_ascii=False),
        core_thesis=payload.core_thesis,
        alert_rules_json=json.dumps(
            [r.model_dump() for r in payload.alert_rules], ensure_ascii=False
        ),
        sort_order=payload.sort_order,
        created_at=now,
        updated_at=now,
    )
    db.add(asset)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"标的 {asset.market}:{asset.symbol} 已存在于自选池中",
        ) from exc
    db.refresh(asset)
    res = _asset_to_response(asset)
    await event_hub.broadcast("invest.updated", {"action": "asset_created", "id": asset.id})
    return res


@router.patch("/assets/{asset_id}", response_model=InvestAssetResponse)
async def update_asset(
    asset_id: str,
    payload: InvestAssetUpdate,
    db: Session = Depends(get_db),
) -> InvestAssetResponse:
    asset = db.get(InvestAsset, asset_id)
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")

    try:
        assert_no_secrets(payload.name, payload.core_thesis)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    updates = payload.model_dump(exclude_unset=True)
    if "sector_tags" in updates and updates["sector_tags"] is not None:
        asset.sector_tags = json.dumps(updates.pop("sector_tags"), ensure_ascii=False)
    if "alert_rules" in updates and updates["alert_rules"] is not None:
        asset.alert_rules_json = json.dumps(updates.pop("alert_rules"), ensure_ascii=False)
    for k, v in updates.items():
        setattr(asset, k, v)
    asset.updated_at = utc_now_iso()
    db.commit()
    db.refresh(asset)
    await event_hub.broadcast("invest.updated", {"action": "asset_updated", "id": asset.id})
    return _asset_to_response(asset)


@router.delete("/assets/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_asset(asset_id: str, db: Session = Depends(get_db)) -> None:
    asset = db.get(InvestAsset, asset_id)
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")
    db.delete(asset)
    db.commit()
    await event_hub.broadcast("invest.updated", {"action": "asset_deleted", "id": asset_id})


@router.get("/quotes", response_model=list[QuoteItem])
async def get_live_quotes(
    check_alerts: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> list[QuoteItem]:
    assets = list(db.scalars(select(InvestAsset)).all())
    quotes = await fetch_quotes_for_assets(assets)
    if check_alerts:
        await evaluate_price_alerts(assets, quotes)
    return quotes


@router.get("/search", response_model=list[InvestSearchItem])
async def search_symbols(
    q: str = Query(min_length=1, max_length=64),
    market: str | None = Query(default=None),
    limit: int = Query(default=12, ge=1, le=20),
) -> list[InvestSearchItem]:
    return await search_invest_symbols(q, market=market, limit=limit)


@router.post("/assets/suggest-thesis", response_model=InvestThesisSuggestResponse)
async def suggest_thesis(
    payload: InvestThesisSuggestRequest,
) -> InvestThesisSuggestResponse:
    return await suggest_asset_core_thesis(
        market=payload.market,
        symbol=payload.symbol.strip().upper(),
        name=payload.name.strip(),
        sector_tags=payload.sector_tags,
    )


@router.get("/assets/{asset_id}/profile", response_model=StockProfileResponse)
async def get_asset_profile(
    asset_id: str,
    refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> StockProfileResponse:
    asset = db.get(InvestAsset, asset_id)
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")
    return await fetch_asset_profile(db, asset, refresh=refresh)


@router.post("/assets/{asset_id}/note")
async def create_asset_obsidian_note(
    asset_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    asset = db.get(InvestAsset, asset_id)
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")

    tags = json.loads(asset.sector_tags or "[]")
    subdir = "Investing/Sectors" if asset.group_type == "sector_track" else "Investing/Stocks"
    doc_type = "sector" if asset.group_type == "sector_track" else "stock"
    body = (
        f"# {asset.name} ({asset.market}:{asset.symbol})\n\n"
        f"## 核心投资逻辑\n\n{asset.core_thesis or '（待补充核心逻辑）'}\n\n"
        f"## 关键催化与风险\n\n- 催化因素：\n- 核心风险：\n\n"
        f"## 跟踪记录\n\n- {utc_now_iso()[:10]}：建档纳入 Hyperman 观察。\n"
    )
    try:
        doc = obsidian_sync.create_or_append_structured_note(
            db,
            subdir=subdir,
            filename=f"{asset.market}-{asset.symbol}-{asset.name}.md",
            doc_type=doc_type,
            title=f"{asset.name} ({asset.symbol}) 投研档案",
            body=body,
            tags=tags + ["investing", asset.market.lower()],
            related_ids=[asset.id],
            extra_frontmatter={"symbol": asset.symbol, "market": asset.market},
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    asset.obsidian_note_id = doc.id
    asset.updated_at = utc_now_iso()
    db.commit()
    await event_hub.broadcast("obsidian.changed", {"action": "created", "doc_id": doc.id})
    return {"doc_id": doc.id, "rel_path": doc.rel_path}


# --- Events & Catalysts ---
def _build_event_filters(min_score: int, source: str | None, q: str | None) -> list[Any]:
    conds: list[Any] = [InvestEvent.relevance_score >= min_score]
    clean_source = (source or "").strip()
    if clean_source and clean_source != "all":
        conds.append(InvestEvent.source == clean_source)
    clean_q = (q or "").strip()
    if clean_q:
        for token in [tok for tok in clean_q.split() if tok][:6]:
            pattern = f"%{token}%"
            conds.append(
                or_(
                    InvestEvent.title.ilike(pattern),
                    InvestEvent.content.ilike(pattern),
                    InvestEvent.ai_impact_analysis.ilike(pattern),
                )
            )
    return conds


@router.get("/events", response_model=list[InvestEventResponse])
def list_events(
    min_score: int = Query(default=0, ge=0, le=100),
    source: str | None = Query(default=None),
    q: str | None = Query(default=None, max_length=120),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
) -> list[InvestEventResponse]:
    conds = _build_event_filters(min_score, source, q)
    stmt = (
        select(InvestEvent)
        .where(*conds)
        .order_by(InvestEvent.published_at.desc(), InvestEvent.created_at.desc())
        .offset(offset)
        .limit(limit)
    )
    rows = db.scalars(stmt).all()
    return [_event_to_response(r) for r in rows]


@router.get("/events/paged", response_model=InvestEventPageResponse)
def list_events_paged(
    min_score: int = Query(default=0, ge=0, le=100),
    source: str | None = Query(default=None),
    q: str | None = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
) -> InvestEventPageResponse:
    conds = _build_event_filters(min_score, source, q)
    total = int(
        db.scalar(select(func.count()).select_from(InvestEvent).where(*conds)) or 0
    )
    offset = (page - 1) * page_size
    stmt = (
        select(InvestEvent)
        .where(*conds)
        .order_by(InvestEvent.published_at.desc(), InvestEvent.created_at.desc())
        .offset(offset)
        .limit(page_size)
    )
    rows = db.scalars(stmt).all()
    return InvestEventPageResponse(
        total=total,
        page=page,
        page_size=page_size,
        items=[_event_to_response(r) for r in rows],
    )


@router.post("/events", response_model=InvestEventResponse, status_code=status.HTTP_201_CREATED)
async def create_event(
    payload: InvestEventCreate,
    db: Session = Depends(get_db),
) -> InvestEventResponse:
    try:
        assert_no_secrets(payload.title, payload.content)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    evt, _ = await ingest_invest_event(
        db,
        source=payload.source,
        title=payload.title,
        content=payload.content,
        published_at=payload.published_at,
        external_id=payload.external_id,
    )
    return _event_to_response(evt)


@router.post("/events/sync")
async def trigger_telegraph_sync(
    sources: str = Query(default="cls,eastmoney,ths"),
    limit: int = Query(default=15, ge=1, le=50),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    src_list = [s.strip() for s in sources.split(",") if s.strip()]
    return await sync_market_news(db, sources=src_list, limit=limit)


# --- Trade Plans & Reviews ---
@router.get("/plans", response_model=list[InvestPlanResponse])
def list_plans(
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
) -> list[InvestPlanResponse]:
    stmt = select(InvestPlan).order_by(InvestPlan.created_at.desc())
    if status_filter and status_filter != "all":
        stmt = stmt.where(InvestPlan.status == status_filter)
    plans = list(db.scalars(stmt).all())
    assets = {a.id: a for a in db.scalars(select(InvestAsset)).all()}
    return [_plan_to_response(p, assets.get(p.asset_id)) for p in plans]


@router.post("/plans", response_model=InvestPlanResponse, status_code=status.HTTP_201_CREATED)
async def create_plan(
    payload: InvestPlanCreate,
    db: Session = Depends(get_db),
) -> InvestPlanResponse:
    asset = db.get(InvestAsset, payload.asset_id)
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")

    try:
        assert_no_secrets(payload.entry_logic, payload.catalyst, payload.stop_loss_rule)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    now = utc_now_iso()
    plan = InvestPlan(
        id=new_ulid("pln"),
        asset_id=payload.asset_id,
        direction=payload.direction,
        entry_logic=payload.entry_logic.strip(),
        catalyst=payload.catalyst,
        stop_loss_rule=payload.stop_loss_rule,
        target_rule=payload.target_rule,
        review_due_at=payload.review_due_at,
        status="planned",
        created_at=now,
        updated_at=now,
    )
    db.add(plan)
    sync_linked_reminder(
        db,
        linked_domain="investing",
        linked_entity_id=plan.id,
        title=f"交易计划复盘：{asset.name} ({payload.direction.upper()})",
        body=payload.entry_logic[:120],
        trigger_at=payload.review_due_at,
        deep_link="/investing",
    )
    db.commit()
    db.refresh(plan)
    await event_hub.broadcast("invest.updated", {"action": "plan_created", "id": plan.id})
    return _plan_to_response(plan, asset)


@router.patch("/plans/{plan_id}", response_model=InvestPlanResponse)
async def update_plan(
    plan_id: str,
    payload: InvestPlanUpdate,
    db: Session = Depends(get_db),
) -> InvestPlanResponse:
    plan = db.get(InvestPlan, plan_id)
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan not found")
    asset = db.get(InvestAsset, plan.asset_id)

    try:
        assert_no_secrets(payload.entry_logic, payload.review_note)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    updates = payload.model_dump(exclude_unset=True)
    for k, v in updates.items():
        setattr(plan, k, v)
    plan.updated_at = utc_now_iso()

    if "review_due_at" in updates or payload.status in {"reviewed", "cancelled"}:
        effective_due = None if plan.status in {"reviewed", "cancelled"} else plan.review_due_at
        sync_linked_reminder(
            db,
            linked_domain="investing",
            linked_entity_id=plan.id,
            title=(
                f"交易计划复盘：{asset.name if asset else plan.asset_id} ({plan.direction.upper()})"
            ),
            body=plan.entry_logic[:120],
            trigger_at=effective_due,
            deep_link="/investing",
        )

    db.commit()
    db.refresh(plan)
    await event_hub.broadcast("invest.updated", {"action": "plan_updated", "id": plan.id})
    return _plan_to_response(plan, asset)


@router.delete("/plans/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_plan(plan_id: str, db: Session = Depends(get_db)) -> None:
    plan = db.get(InvestPlan, plan_id)
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan not found")
    delete_linked_reminders(db, linked_domain="investing", linked_entity_id=plan.id)
    db.delete(plan)
    db.commit()
    await event_hub.broadcast("invest.updated", {"action": "plan_deleted", "id": plan_id})


@router.post("/plans/{plan_id}/archive-note")
async def archive_plan_to_obsidian(
    plan_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    plan = db.get(InvestPlan, plan_id)
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan not found")
    asset = db.get(InvestAsset, plan.asset_id)
    label = f"{asset.symbol}-{asset.name}" if asset else plan.asset_id
    date_prefix = utc_now_iso()[:10]
    body = (
        f"# 交易计划与复盘：{label} [{plan.direction.upper()}]\n\n"
        f"- **状态**：{plan.status}\n"
        f"- **验证日期**：{plan.review_due_at or '-'}\n\n"
        f"## 买入 / 操作逻辑\n\n{plan.entry_logic}\n\n"
        f"## 预期催化\n\n{plan.catalyst or '无'}\n\n"
        f"## 止损与止盈纪律\n\n"
        f"- **止损条件**：{plan.stop_loss_rule or '未设定'}\n"
        f"- **目标验证**：{plan.target_rule or '未设定'}\n\n"
        f"## 复盘结论\n\n{plan.review_note or '（待补充复盘结论）'}\n"
    )
    try:
        doc = obsidian_sync.create_or_append_structured_note(
            db,
            subdir="Investing/Reviews",
            filename=f"{date_prefix}-{label}-{plan.direction}.md",
            doc_type="review",
            title=f"交易复盘：{label} ({plan.direction})",
            body=body,
            tags=["investing", "trade-review", plan.direction],
            related_ids=[plan.id, plan.asset_id],
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    plan.obsidian_note_id = doc.id
    plan.updated_at = utc_now_iso()
    db.commit()
    await event_hub.broadcast("obsidian.changed", {"action": "created", "doc_id": doc.id})
    return {"doc_id": doc.id, "rel_path": doc.rel_path}
