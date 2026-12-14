"""Lightweight Cost & Subscription Ledger API."""

from __future__ import annotations

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.db.database import get_db
from app.db.models import CostLedger, SoftwareCatalog
from app.schemas import CostCreate, CostResponse, CostSummaryResponse

router = APIRouter(
    prefix="/api/v1/costs",
    tags=["costs"],
    dependencies=[Depends(require_auth)],
)

# Simple FX approximation (CNY base) for unified personal overview
_TO_CNY = {"CNY": 1.0, "RMB": 1.0, "USD": 7.25, "HKD": 0.93, "EUR": 7.85}
_SUPPORTED_DISPLAY_CURRENCIES = {"CNY", "USD", "HKD"}


def _convert_currency(amount: float, src_currency: str, dst_currency: str) -> float:
    src = (src_currency or "CNY").upper()
    dst = (dst_currency or "CNY").upper()
    if src == dst:
        return amount
    cny_val = amount * _TO_CNY.get(src, 1.0)
    dst_rate = _TO_CNY.get(dst, 1.0)
    return cny_val / dst_rate if dst_rate > 0 else cny_val


def _to_response(item: CostLedger) -> CostResponse:
    return CostResponse(
        id=item.id,
        category=item.category,
        title=item.title,
        amount=item.amount,
        direction=item.direction,
        currency=item.currency,
        occurred_at=item.occurred_at,
        linked_entity_type=item.linked_entity_type,
        linked_entity_id=item.linked_entity_id,
        note=item.note,
        created_at=item.created_at,
    )


@router.get("", response_model=list[CostResponse])
def list_costs(
    category: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
) -> list[CostResponse]:
    stmt = select(CostLedger).order_by(CostLedger.occurred_at.desc()).limit(limit)
    if category and category != "all":
        stmt = stmt.where(CostLedger.category == category)
    rows = db.scalars(stmt).all()
    return [_to_response(r) for r in rows]


@router.post("", response_model=CostResponse, status_code=status.HTTP_201_CREATED)
async def create_cost(payload: CostCreate, db: Session = Depends(get_db)) -> CostResponse:
    now = utc_now_iso()
    direction = "in" if payload.category == "business_revenue" else payload.direction
    entry = CostLedger(
        id=new_ulid("cst"),
        category=payload.category,
        title=payload.title.strip(),
        amount=payload.amount,
        direction=direction,
        currency=payload.currency.upper(),
        occurred_at=payload.occurred_at or now[:10],
        linked_entity_type=payload.linked_entity_type,
        linked_entity_id=payload.linked_entity_id,
        note=payload.note,
        created_at=now,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    await event_hub.broadcast("costs.updated", {"action": "created", "id": entry.id})
    return _to_response(entry)


@router.delete("/{cost_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_cost(cost_id: str, db: Session = Depends(get_db)) -> None:
    item = db.get(CostLedger, cost_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cost entry not found")
    db.delete(item)
    db.commit()
    await event_hub.broadcast("costs.updated", {"action": "deleted", "id": cost_id})


@router.get("/summary", response_model=CostSummaryResponse)
def get_cost_summary(
    currency: str = Query(default="CNY"),
    db: Session = Depends(get_db),
) -> CostSummaryResponse:
    display_currency = currency.strip().upper()
    if display_currency not in _SUPPORTED_DISPLAY_CURRENCIES:
        display_currency = "CNY"

    # 1. Recurring software subscriptions (normalized to requested display currency)
    active_sw = list(
        db.scalars(select(SoftwareCatalog).where(SoftwareCatalog.status == "active")).all()
    )
    monthly_sw = 0.0
    today = datetime.now().date()
    horizon = today + timedelta(days=30)
    upcoming: list[dict[str, object]] = []

    for sw in active_sw:
        norm_price = _convert_currency(sw.price_amount, sw.price_currency, display_currency)
        if sw.billing_cycle == "monthly":
            monthly_sw += norm_price
        elif sw.billing_cycle == "yearly":
            monthly_sw += norm_price / 12.0

        if sw.next_renewal_at:
            try:
                rdate = datetime.strptime(sw.next_renewal_at[:10], "%Y-%m-%d").date()
                if today <= rdate <= horizon:
                    upcoming.append(
                        {
                            "id": sw.id,
                            "name": sw.name,
                            "next_renewal_at": sw.next_renewal_at[:10],
                            "price_amount": sw.price_amount,
                            "price_currency": sw.price_currency,
                            "days_left": (rdate - today).days,
                        }
                    )
            except ValueError:
                pass

    upcoming.sort(key=lambda x: str(x["next_renewal_at"]))

    # 2. Ledger totals (normalized to requested display currency)
    ledger = list(db.scalars(select(CostLedger)).all())
    total_out = 0.0
    total_in = 0.0
    by_category: dict[str, float] = {
        "software_sub": 0.0,
        "ai_api": 0.0,
        "business_expense": 0.0,
        "business_revenue": 0.0,
    }
    for row in ledger:
        val = _convert_currency(row.amount, row.currency, display_currency)
        by_category[row.category] = round(by_category.get(row.category, 0.0) + val, 2)
        if row.direction == "in":
            total_in += val
        else:
            total_out += val

    return CostSummaryResponse(
        currency=display_currency,
        monthly_recurring_software=round(monthly_sw, 2),
        annualized_software=round(monthly_sw * 12.0, 2),
        total_out=round(total_out, 2),
        total_in=round(total_in, 2),
        net_balance=round(total_in - total_out, 2),
        by_category=by_category,
        upcoming_renewals=upcoming,
    )
