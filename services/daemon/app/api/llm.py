"""LLM API Provider Management API (DeepSeek / GLM / Qwen / ChatGPT / Gemini / Claude / Custom)."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.llm_client import (
    AI_FEATURE_DEFINITIONS,
    BUILTIN_VENDOR_PRESETS,
    backfill_chat_usage_if_empty,
    delete_provider_api_key,
    ensure_builtin_llm_providers,
    fetch_provider_models,
    get_llm_failover_config,
    get_llm_feature_routing,
    get_provider_api_key,
    mask_api_key,
    recalculate_zero_cost_usage_logs,
    reset_failover_state,
    resolve_default_llm_candidates,
    resolve_default_llm_config,
    save_llm_failover_config,
    save_llm_feature_routing,
    set_provider_api_key,
    test_provider_connection,
    test_stateless_connection,
)
from app.db.database import get_db
from app.db.models import LlmProvider, LlmUsageLog, SystemSetting
from app.schemas import (
    ActiveDefaultLlmResponse,
    LlmDailyTrendPoint,
    LlmFailoverCandidate,
    LlmFailoverConfig,
    LlmFailoverStatusResponse,
    LlmFeatureRouteItem,
    LlmFeatureRoutingUpdateRequest,
    LlmFeatureUsageBreakdown,
    LlmModelsFetchRequest,
    LlmModelsFetchResponse,
    LlmModelUsageBreakdown,
    LlmProviderCreate,
    LlmProviderResponse,
    LlmProviderUpdate,
    LlmProviderUsageBreakdown,
    LlmQuotaConfig,
    LlmQuotaStatus,
    LlmStatelessModelsFetchRequest,
    LlmStatelessTestRequest,
    LlmTestResponse,
    LlmUsageLogListResponse,
    LlmUsageLogResponse,
    LlmUsageSummaryResponse,
    LlmUsageTotals,
    LlmVendorPreset,
)

router = APIRouter(
    prefix="/api/v1/llm",
    tags=["llm"],
    dependencies=[Depends(require_auth)],
)


def _to_response(p: LlmProvider) -> LlmProviderResponse:
    models: list[str] = []
    try:
        parsed = json.loads(p.models_json or "[]")
        if isinstance(parsed, list):
            models = [str(x).strip() for x in parsed if str(x).strip()]
    except json.JSONDecodeError:
        models = []
    if p.default_model and p.default_model not in models:
        models = [p.default_model, *models]

    extra = None
    if p.extra_json:
        try:
            extra = json.loads(p.extra_json)
        except json.JSONDecodeError:
            extra = None

    raw_key = get_provider_api_key(p.id)
    return LlmProviderResponse(
        id=p.id,
        name=p.name,
        vendor=p.vendor,
        protocol=p.protocol,
        base_url=p.base_url,
        models=models,
        default_model=p.default_model,
        has_api_key=bool(raw_key),
        api_key_masked=mask_api_key(raw_key),
        is_enabled=bool(p.is_enabled),
        is_default=bool(p.is_default),
        extra=extra,
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


@router.get("/presets", response_model=list[LlmVendorPreset])
def list_vendor_presets() -> list[LlmVendorPreset]:
    return [LlmVendorPreset(**item) for item in BUILTIN_VENDOR_PRESETS]


@router.get("/active-default", response_model=ActiveDefaultLlmResponse)
def get_active_default_llm(db: Session = Depends(get_db)) -> ActiveDefaultLlmResponse:
    ensure_builtin_llm_providers(db)
    cfg = resolve_default_llm_config(db)
    if not cfg:
        return ActiveDefaultLlmResponse(configured=False, source="heuristic_only")
    return ActiveDefaultLlmResponse(
        configured=True,
        source=cfg["source"],
        provider_id=cfg.get("provider_id"),
        provider_name=cfg.get("provider_name"),
        vendor=cfg.get("vendor"),
        model=cfg.get("model"),
    )


@router.get("/providers", response_model=list[LlmProviderResponse])
def list_providers(db: Session = Depends(get_db)) -> list[LlmProviderResponse]:
    ensure_builtin_llm_providers(db)
    rows = db.scalars(
        select(LlmProvider).order_by(
            LlmProvider.is_default.desc(),
            LlmProvider.is_enabled.desc(),
            LlmProvider.created_at.asc(),
        )
    ).all()
    return [_to_response(r) for r in rows]


@router.post("/providers", response_model=LlmProviderResponse, status_code=status.HTTP_201_CREATED)
async def create_provider(
    payload: LlmProviderCreate,
    db: Session = Depends(get_db),
) -> LlmProviderResponse:
    ensure_builtin_llm_providers(db)
    now = utc_now_iso()
    cleaned_models = [m.strip() for m in payload.models if m.strip()]
    default_model = payload.default_model.strip()
    if default_model not in cleaned_models:
        cleaned_models = [default_model, *cleaned_models]

    # Auto-promote to default if requested or no default exists yet and enabled
    make_default = payload.is_default
    if not make_default and payload.is_enabled:
        has_default = db.scalar(
            select(LlmProvider.id).where(LlmProvider.is_default == 1).limit(1)
        )
        if not has_default:
            make_default = True

    if make_default:
        db.execute(update(LlmProvider).values(is_default=0))

    provider = LlmProvider(
        id=new_ulid("llm"),
        name=payload.name.strip(),
        vendor=payload.vendor,
        protocol=payload.protocol,
        base_url=payload.base_url.strip().rstrip("/"),
        models_json=json.dumps(cleaned_models, ensure_ascii=False),
        default_model=default_model,
        is_enabled=1 if payload.is_enabled else 0,
        is_default=1 if make_default else 0,
        extra_json=json.dumps(payload.extra or {}, ensure_ascii=False),
        created_at=now,
        updated_at=now,
    )
    db.add(provider)
    db.commit()
    db.refresh(provider)

    if payload.api_key and payload.api_key.strip():
        set_provider_api_key(provider.id, payload.api_key)

    await event_hub.broadcast("llm.updated", {"action": "created", "id": provider.id})
    return _to_response(provider)


@router.patch("/providers/{provider_id}", response_model=LlmProviderResponse)
async def update_provider(
    provider_id: str,
    payload: LlmProviderUpdate,
    db: Session = Depends(get_db),
) -> LlmProviderResponse:
    provider = db.get(LlmProvider, provider_id)
    if not provider:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="LLM provider not found")

    if payload.name is not None:
        provider.name = payload.name.strip()
    if payload.vendor is not None:
        provider.vendor = payload.vendor
    if payload.protocol is not None:
        provider.protocol = payload.protocol
    if payload.base_url is not None:
        provider.base_url = payload.base_url.strip().rstrip("/")
    if payload.default_model is not None:
        provider.default_model = payload.default_model.strip()
    if payload.models is not None:
        cleaned = [m.strip() for m in payload.models if m.strip()]
        if provider.default_model and provider.default_model not in cleaned:
            cleaned = [provider.default_model, *cleaned]
        provider.models_json = json.dumps(cleaned, ensure_ascii=False)
    elif payload.default_model is not None:
        existing_models = json.loads(provider.models_json or "[]")
        if provider.default_model not in existing_models:
            existing_models = [provider.default_model, *existing_models]
            provider.models_json = json.dumps(existing_models, ensure_ascii=False)

    if payload.extra is not None:
        provider.extra_json = json.dumps(payload.extra, ensure_ascii=False)

    if payload.clear_api_key:
        delete_provider_api_key(provider.id)
    elif payload.api_key is not None and payload.api_key.strip():
        set_provider_api_key(provider.id, payload.api_key)

    if payload.is_enabled is not None:
        provider.is_enabled = 1 if payload.is_enabled else 0
    if payload.is_default is True:
        db.execute(update(LlmProvider).values(is_default=0))
        provider.is_default = 1
        provider.is_enabled = 1
    elif payload.is_default is False:
        provider.is_default = 0
    elif provider.is_enabled == 1:
        has_default = db.scalar(
            select(LlmProvider.id).where(LlmProvider.is_default == 1).limit(1)
        )
        if not has_default:
            provider.is_default = 1

    provider.updated_at = utc_now_iso()
    db.commit()
    db.refresh(provider)
    await event_hub.broadcast("llm.updated", {"action": "updated", "id": provider.id})
    return _to_response(provider)


@router.delete("/providers/{provider_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_provider(provider_id: str, db: Session = Depends(get_db)) -> None:
    provider = db.get(LlmProvider, provider_id)
    if not provider:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="LLM provider not found")
    db.delete(provider)
    db.commit()
    delete_provider_api_key(provider_id)
    await event_hub.broadcast("llm.updated", {"action": "deleted", "id": provider_id})


@router.post("/providers/{provider_id}/test", response_model=LlmTestResponse)
async def test_provider(
    provider_id: str,
    model: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> LlmTestResponse:
    provider = db.get(LlmProvider, provider_id)
    if not provider:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="LLM provider not found")
    api_key = get_provider_api_key(provider.id)
    result = await test_provider_connection(
        provider=provider,
        api_key=api_key,
        model_override=model,
    )
    return LlmTestResponse(**result)


@router.post("/test-connection", response_model=LlmTestResponse)
async def test_connection_stateless(
    payload: LlmStatelessTestRequest,
) -> LlmTestResponse:
    try:
        result = await test_stateless_connection(
            protocol=payload.protocol,
            base_url=payload.base_url.strip(),
            api_key=(payload.api_key or "").strip(),
            model=payload.model.strip(),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    return LlmTestResponse(**result)


@router.post("/fetch-models", response_model=LlmModelsFetchResponse)
async def fetch_models_stateless(
    payload: LlmStatelessModelsFetchRequest,
) -> LlmModelsFetchResponse:
    result = await fetch_provider_models(
        protocol=payload.protocol,
        base_url=payload.base_url.strip(),
        api_key=(payload.api_key or "").strip(),
    )
    return LlmModelsFetchResponse(**result)


@router.post("/providers/{provider_id}/fetch-models", response_model=LlmModelsFetchResponse)
async def fetch_models(
    provider_id: str,
    payload: LlmModelsFetchRequest | None = Body(default=None),
    db: Session = Depends(get_db),
) -> LlmModelsFetchResponse:
    provider = db.get(LlmProvider, provider_id)
    if not provider:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="LLM provider not found")
    saved_key = get_provider_api_key(provider.id)
    protocol = (payload.protocol if payload and payload.protocol else provider.protocol)
    base_url = (
        payload.base_url.strip()
        if payload and payload.base_url and payload.base_url.strip()
        else provider.base_url
    )
    api_key = (
        payload.api_key.strip()
        if payload and payload.api_key and payload.api_key.strip()
        else saved_key
    )
    extra = None
    if provider.extra_json:
        try:
            extra = json.loads(provider.extra_json)
        except json.JSONDecodeError:
            extra = None
    result = await fetch_provider_models(
        protocol=protocol,
        base_url=base_url,
        api_key=api_key,
        extra=extra,
    )
    return LlmModelsFetchResponse(**result)


# --- Quota & Usage Telemetry ---

_QUOTA_KEY = "llm_quota"


def _load_quota_config(db: Session) -> LlmQuotaConfig:
    row = db.get(SystemSetting, _QUOTA_KEY)
    if not row:
        return LlmQuotaConfig()
    try:
        parsed = json.loads(row.value)
        if isinstance(parsed, dict):
            return LlmQuotaConfig(**parsed)
    except Exception:
        pass
    return LlmQuotaConfig()


def _save_quota_config(db: Session, cfg: LlmQuotaConfig) -> LlmQuotaConfig:
    now = utc_now_iso()
    encoded = json.dumps(cfg.model_dump(), ensure_ascii=False)
    row = db.get(SystemSetting, _QUOTA_KEY)
    if row:
        row.value = encoded
        row.updated_at = now
    else:
        db.add(SystemSetting(key=_QUOTA_KEY, value=encoded, updated_at=now))
    db.commit()
    return cfg


def _usage_log_to_response(r: LlmUsageLog) -> LlmUsageLogResponse:
    return LlmUsageLogResponse(
        id=r.id,
        feature=r.feature,
        provider_id=r.provider_id,
        provider_name=r.provider_name,
        vendor=r.vendor,
        model=r.model,
        status=r.status,
        prompt_tokens=r.prompt_tokens,
        completion_tokens=r.completion_tokens,
        total_tokens=r.total_tokens,
        tokens_estimated=bool(r.tokens_estimated),
        estimated_cost_usd=round(float(r.estimated_cost_usd or 0.0), 6),
        latency_ms=r.latency_ms,
        conversation_id=r.conversation_id,
        source_title=r.source_title,
        request_preview=r.request_preview,
        response_preview=r.response_preview,
        error_message=r.error_message,
        created_at=r.created_at,
    )


def _aggregate_totals(rows: list[LlmUsageLog]) -> LlmUsageTotals:
    calls = len(rows)
    ok_calls = sum(1 for r in rows if r.status == "ok")
    error_calls = calls - ok_calls
    p_tok = sum(int(r.prompt_tokens or 0) for r in rows)
    c_tok = sum(int(r.completion_tokens or 0) for r in rows)
    t_tok = sum(int(r.total_tokens or 0) for r in rows)
    cost = round(sum(float(r.estimated_cost_usd or 0.0) for r in rows), 6)
    return LlmUsageTotals(
        calls=calls,
        ok_calls=ok_calls,
        error_calls=error_calls,
        prompt_tokens=p_tok,
        completion_tokens=c_tok,
        total_tokens=t_tok,
        estimated_cost_usd=cost,
    )


@router.get("/quota", response_model=LlmQuotaConfig)
def get_llm_quota(db: Session = Depends(get_db)) -> LlmQuotaConfig:
    return _load_quota_config(db)


@router.put("/quota", response_model=LlmQuotaConfig)
async def update_llm_quota(
    payload: LlmQuotaConfig,
    db: Session = Depends(get_db),
) -> LlmQuotaConfig:
    saved = _save_quota_config(db, payload)
    await event_hub.broadcast("llm.updated", {"action": "quota_updated"})
    return saved


def _build_failover_status(db: Session) -> LlmFailoverStatusResponse:
    cfg_dict = get_llm_failover_config(db)
    auto = bool(cfg_dict.get("auto_failover", True))
    raw_cands = resolve_default_llm_candidates(
        db=db,
        include_same_provider_alternates=auto,
        respect_cooldown=True,
    )
    candidates = [
        LlmFailoverCandidate(
            provider_id=c.get("provider_id"),
            provider_name=str(c.get("provider_name") or ""),
            vendor=c.get("vendor"),
            model=str(c.get("model") or ""),
            is_default=bool(c.get("is_default")),
            is_alternate_model=bool(c.get("is_alternate_model")),
            cooled_down=bool(c.get("cooled_down")),
            cooldown_remaining_sec=int(c.get("cooldown_remaining_sec") or 0),
        )
        for c in raw_cands
    ]
    return LlmFailoverStatusResponse(
        config=LlmFailoverConfig(**cfg_dict),
        candidates=candidates,
    )


@router.get("/failover", response_model=LlmFailoverStatusResponse)
def get_llm_failover(db: Session = Depends(get_db)) -> LlmFailoverStatusResponse:
    return _build_failover_status(db)


@router.put("/failover", response_model=LlmFailoverStatusResponse)
async def update_llm_failover(
    payload: LlmFailoverConfig,
    db: Session = Depends(get_db),
) -> LlmFailoverStatusResponse:
    save_llm_failover_config(db, payload.model_dump())
    await event_hub.broadcast("llm.updated", {"action": "failover_updated"})
    return _build_failover_status(db)


@router.post("/failover/reset-cooldown", response_model=LlmFailoverStatusResponse)
async def reset_llm_failover_cooldown(
    db: Session = Depends(get_db),
) -> LlmFailoverStatusResponse:
    reset_failover_state()
    await event_hub.broadcast("llm.updated", {"action": "failover_cooldown_reset"})
    return _build_failover_status(db)


def _build_feature_routing_response(db: Session) -> list[LlmFeatureRouteItem]:
    ensure_builtin_llm_providers(db)
    routing = get_llm_feature_routing(db)
    default_cfg = resolve_default_llm_config(db)
    enabled_provs = {
        p.id: p
        for p in db.scalars(select(LlmProvider).where(LlmProvider.is_enabled == 1)).all()
    }
    items: list[LlmFeatureRouteItem] = []
    for meta in AI_FEATURE_DEFINITIONS:
        feat = meta["feature"]
        r = routing.get(feat) or {"enabled": True, "provider_id": None, "model": None}
        enabled = bool(r.get("enabled", True))
        prov_id = r.get("provider_id")
        model = r.get("model")

        eff_mode: str = "unconfigured"
        eff_prov_name: str | None = None
        eff_model: str | None = None

        if not enabled:
            eff_mode = "disabled"
        elif prov_id and prov_id in enabled_provs:
            p = enabled_provs[prov_id]
            eff_mode = "pinned"
            eff_prov_name = p.name
            eff_model = model or p.default_model
        elif default_cfg is not None:
            eff_mode = "default"
            eff_prov_name = str(default_cfg.get("provider_name") or "") or None
            eff_model = str(default_cfg.get("model") or "") or None
        else:
            eff_mode = "unconfigured"

        items.append(
            LlmFeatureRouteItem(
                feature=feat,
                name_zh=meta["name_zh"],
                name_en=meta["name_en"],
                desc_zh=meta["desc_zh"],
                desc_en=meta["desc_en"],
                enabled=enabled,
                provider_id=prov_id if (prov_id and prov_id in enabled_provs) else None,
                model=model if (prov_id and prov_id in enabled_provs) else None,
                effective_mode=eff_mode,  # type: ignore[arg-type]
                effective_provider_name=eff_prov_name,
                effective_model=eff_model,
            )
        )
    return items


@router.get("/feature-routing", response_model=list[LlmFeatureRouteItem])
def get_feature_routing(db: Session = Depends(get_db)) -> list[LlmFeatureRouteItem]:
    return _build_feature_routing_response(db)


@router.put("/feature-routing", response_model=list[LlmFeatureRouteItem])
async def update_feature_routing(
    payload: LlmFeatureRoutingUpdateRequest,
    db: Session = Depends(get_db),
) -> list[LlmFeatureRouteItem]:
    save_llm_feature_routing(db, [entry.model_dump() for entry in payload.routes])
    await event_hub.broadcast("llm.updated", {"action": "feature_routing_updated"})
    return _build_feature_routing_response(db)


def _iso_to_local_date(ts: str | None) -> str:
    if not ts:
        return ""
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt.astimezone().strftime("%Y-%m-%d")
    except ValueError:
        return ts[:10]


@router.get("/usage/summary", response_model=LlmUsageSummaryResponse)
def get_llm_usage_summary(
    days: int = Query(default=30, ge=1, le=365),
    period: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> LlmUsageSummaryResponse:
    ensure_builtin_llm_providers(db)
    backfill_chat_usage_if_empty(db)
    recalculate_zero_cost_usage_logs(db)

    now_local = datetime.now().astimezone()
    today_str = now_local.strftime("%Y-%m-%d")
    yesterday_str = (now_local - timedelta(days=1)).strftime("%Y-%m-%d")
    month_prefix = now_local.strftime("%Y-%m")

    period_key = (period or "").strip().lower()
    if period_key == "today":
        effective_days = 1
    elif period_key == "yesterday":
        effective_days = 1
    elif period_key == "7d":
        effective_days = 7
    elif period_key == "30d":
        effective_days = 30
    elif period_key == "90d":
        effective_days = 90
    else:
        effective_days = days
        period_key = f"{days}d"

    since_dt = now_local - timedelta(days=max(effective_days, 7) - 1)
    since_str = (now_local - timedelta(days=effective_days - 1)).strftime("%Y-%m-%d")
    # Pull 1 extra day buffer in UTC so local timezone offset never drops boundary rows
    fetch_earliest_utc = (
        min(
            datetime.fromisoformat(f"{month_prefix}-01T00:00:00").replace(
                tzinfo=now_local.tzinfo
            ),
            since_dt,
            now_local - timedelta(days=2),
        )
        - timedelta(days=1)
    ).astimezone(UTC).strftime("%Y-%m-%d")

    rows = db.scalars(
        select(LlmUsageLog)
        .where(LlmUsageLog.created_at >= fetch_earliest_utc)
        .order_by(LlmUsageLog.id.desc())
    ).all()

    dated_rows = [(_iso_to_local_date(r.created_at), r) for r in rows]
    today_rows = [r for d, r in dated_rows if d == today_str]
    yesterday_rows = [r for d, r in dated_rows if d == yesterday_str]
    month_rows = [r for d, r in dated_rows if d.startswith(month_prefix)]

    if period_key == "today":
        period_rows = today_rows
    elif period_key == "yesterday":
        period_rows = yesterday_rows
    else:
        period_rows = [r for d, r in dated_rows if d >= since_str]

    today_totals = _aggregate_totals(today_rows)
    yesterday_totals = _aggregate_totals(yesterday_rows)
    month_totals = _aggregate_totals(month_rows)
    period_totals = _aggregate_totals(period_rows)
    quota = _load_quota_config(db)

    token_pct = (
        round((month_totals.total_tokens / quota.monthly_token_limit) * 100.0, 1)
        if quota.monthly_token_limit > 0
        else None
    )
    budget_pct = (
        round((month_totals.estimated_cost_usd / quota.monthly_budget_usd) * 100.0, 1)
        if quota.monthly_budget_usd > 0
        else None
    )
    daily_pct = (
        round((today_totals.calls / quota.daily_call_limit) * 100.0, 1)
        if quota.daily_call_limit > 0
        else None
    )
    alert_triggered = any(
        pct is not None and pct >= quota.alert_threshold_pct
        for pct in (token_pct, budget_pct, daily_pct)
    )
    quota_status = LlmQuotaStatus(
        token_used_pct=token_pct,
        budget_used_pct=budget_pct,
        daily_calls_used_pct=daily_pct,
        alert_triggered=alert_triggered,
    )

    # Breakdown by feature
    feature_groups: dict[str, list[LlmUsageLog]] = {}
    for r in period_rows:
        feature_groups.setdefault(r.feature or "internal", []).append(r)
    by_feature: list[LlmFeatureUsageBreakdown] = []
    for feat, grp in feature_groups.items():
        latencies = [r.latency_ms for r in grp if r.latency_ms is not None]
        avg_lat = int(sum(latencies) / len(latencies)) if latencies else None
        tot = _aggregate_totals(grp)
        by_feature.append(
            LlmFeatureUsageBreakdown(
                feature=feat,
                calls=tot.calls,
                ok_calls=tot.ok_calls,
                error_calls=tot.error_calls,
                prompt_tokens=tot.prompt_tokens,
                completion_tokens=tot.completion_tokens,
                total_tokens=tot.total_tokens,
                estimated_cost_usd=tot.estimated_cost_usd,
                avg_latency_ms=avg_lat,
            )
        )
    by_feature.sort(key=lambda x: (-x.total_tokens, -x.calls))

    # Provider quotas from LlmProvider.extra_json
    all_providers = db.scalars(select(LlmProvider)).all()
    prov_quota_map: dict[str, tuple[int, float, str, str]] = {}
    for p in all_providers:
        q_tok = 0
        q_usd = 0.0
        if p.extra_json:
            try:
                ex = json.loads(p.extra_json)
                if isinstance(ex, dict):
                    q_tok = max(0, int(ex.get("quota_monthly_tokens") or 0))
                    q_usd = max(0.0, float(ex.get("quota_monthly_usd") or 0.0))
            except Exception:
                pass
        prov_quota_map[p.id] = (q_tok, q_usd, p.name, p.vendor)

    # Breakdown by provider (include period stats + current month stats for quota comparison)
    prov_period: dict[str, list[LlmUsageLog]] = {}
    for r in period_rows:
        key = r.provider_id or f"name:{r.provider_name or 'Unknown'}"
        prov_period.setdefault(key, []).append(r)
    prov_month: dict[str, list[LlmUsageLog]] = {}
    for r in month_rows:
        key = r.provider_id or f"name:{r.provider_name or 'Unknown'}"
        prov_month.setdefault(key, []).append(r)

    all_prov_keys = set(prov_period.keys()) | set(prov_month.keys())
    for pid, (q_tok, q_usd, _, _) in prov_quota_map.items():
        if q_tok > 0 or q_usd > 0:
            all_prov_keys.add(pid)

    by_provider: list[LlmProviderUsageBreakdown] = []
    for key in all_prov_keys:
        p_grp = prov_period.get(key, [])
        m_grp = prov_month.get(key, [])
        sample = p_grp[0] if p_grp else (m_grp[0] if m_grp else None)
        pid = None if key.startswith("name:") else key
        q_tok, q_usd, cfg_name, cfg_vendor = prov_quota_map.get(
            pid or "",
            (
                0,
                0.0,
                sample.provider_name if sample and sample.provider_name else "Unknown",
                sample.vendor if sample and sample.vendor else "",
            ),
        )
        pt = _aggregate_totals(p_grp)
        mt = _aggregate_totals(m_grp)
        resolved_name = cfg_name or (sample.provider_name if sample else None) or "Unknown"
        by_provider.append(
            LlmProviderUsageBreakdown(
                provider_id=pid,
                provider_name=resolved_name,
                vendor=cfg_vendor or (sample.vendor if sample else None),
                calls=pt.calls,
                total_tokens=pt.total_tokens,
                estimated_cost_usd=pt.estimated_cost_usd,
                month_tokens=mt.total_tokens,
                month_cost_usd=mt.estimated_cost_usd,
                quota_monthly_tokens=q_tok,
                quota_monthly_usd=q_usd,
            )
        )
    by_provider.sort(key=lambda x: (-x.total_tokens, -x.calls))

    # Breakdown by model
    model_groups: dict[tuple[str, str], list[LlmUsageLog]] = {}
    for r in period_rows:
        mk = (r.model or "unknown", r.provider_name or "Unknown")
        model_groups.setdefault(mk, []).append(r)
    by_model: list[LlmModelUsageBreakdown] = []
    for (m_name, p_name), grp in model_groups.items():
        tot = _aggregate_totals(grp)
        by_model.append(
            LlmModelUsageBreakdown(
                model=m_name,
                provider_name=p_name,
                calls=tot.calls,
                total_tokens=tot.total_tokens,
                estimated_cost_usd=tot.estimated_cost_usd,
            )
        )
    by_model.sort(key=lambda x: (-x.total_tokens, -x.calls))

    # Daily trend (up to last 30 days; show at least 7 days for single-day filters)
    chart_days = min(max(effective_days, 7), 30)
    day_buckets: dict[str, list[LlmUsageLog]] = {}
    for offset in range(chart_days - 1, -1, -1):
        d_str = (now_local - timedelta(days=offset)).strftime("%Y-%m-%d")
        day_buckets[d_str] = []
    trend_source = dated_rows if period_key in {"today", "yesterday"} else [
        (_iso_to_local_date(r.created_at), r) for r in period_rows
    ]
    for d_str, r in trend_source:
        if d_str in day_buckets:
            day_buckets[d_str].append(r)
    daily_trend: list[LlmDailyTrendPoint] = []
    for d_str, grp in day_buckets.items():
        chat_c = sum(1 for r in grp if r.feature == "chat")
        internal_c = len(grp) - chat_c
        daily_trend.append(
            LlmDailyTrendPoint(
                date=d_str,
                calls=len(grp),
                chat_calls=chat_c,
                internal_calls=internal_c,
                total_tokens=sum(int(r.total_tokens or 0) for r in grp),
                estimated_cost_usd=round(sum(float(r.estimated_cost_usd or 0.0) for r in grp), 6),
            )
        )

    return LlmUsageSummaryResponse(
        period_days=effective_days,
        period_key=period_key,
        today=today_totals,
        yesterday=yesterday_totals,
        month=month_totals,
        period=period_totals,
        quota=quota,
        quota_status=quota_status,
        by_feature=by_feature,
        by_provider=by_provider,
        by_model=by_model[:20],
        daily_trend=daily_trend,
    )


@router.get("/usage/logs", response_model=LlmUsageLogListResponse)
def list_llm_usage_logs(
    feature: str = Query(default="all"),
    provider_id: str | None = Query(default=None),
    status_filter: str = Query(default="all", alias="status"),
    q: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> LlmUsageLogListResponse:
    backfill_chat_usage_if_empty(db)
    stmt = select(LlmUsageLog)
    count_stmt = select(func.count()).select_from(LlmUsageLog)

    conditions = []
    if feature and feature != "all":
        if feature == "internal_all":
            conditions.append(LlmUsageLog.feature != "chat")
        else:
            conditions.append(LlmUsageLog.feature == feature)
    if provider_id:
        conditions.append(LlmUsageLog.provider_id == provider_id)
    if status_filter and status_filter != "all":
        conditions.append(LlmUsageLog.status == status_filter)
    if q and q.strip():
        like = f"%{q.strip()}%"
        conditions.append(
            or_(
                LlmUsageLog.source_title.ilike(like),
                LlmUsageLog.model.ilike(like),
                LlmUsageLog.provider_name.ilike(like),
                LlmUsageLog.request_preview.ilike(like),
                LlmUsageLog.response_preview.ilike(like),
            )
        )

    for cond in conditions:
        stmt = stmt.where(cond)
        count_stmt = count_stmt.where(cond)

    total = int(db.scalar(count_stmt) or 0)
    rows = db.scalars(
        stmt.order_by(LlmUsageLog.id.desc()).offset(offset).limit(limit)
    ).all()
    return LlmUsageLogListResponse(
        total=total,
        items=[_usage_log_to_response(r) for r in rows],
    )


@router.delete("/usage/logs")
async def clear_llm_usage_logs(
    older_than_days: int | None = Query(default=None, ge=1, le=3650),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    stmt = delete(LlmUsageLog)
    if older_than_days is not None:
        cutoff = (datetime.now(UTC) - timedelta(days=older_than_days)).isoformat()
        stmt = stmt.where(LlmUsageLog.created_at < cutoff)
    result = db.execute(stmt)
    db.commit()
    await event_hub.broadcast("llm.updated", {"action": "usage_cleared"})
    return {"deleted": int(result.rowcount or 0)}
