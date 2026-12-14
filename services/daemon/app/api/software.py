"""Software Asset Catalog API (desensitized accounts, 7-day renewal alerts, Obsidian guides)."""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.linker import delete_linked_reminders, sync_linked_reminder
from app.core.llm_client import complete_default_llm_json
from app.core.obsidian_sync import obsidian_sync
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.db.database import get_db
from app.db.models import AgentSession, SoftwareCatalog
from app.schemas import SoftwareCreate, SoftwareResponse, SoftwareUpdate

logger = logging.getLogger("hyperman.software")

router = APIRouter(
    prefix="/api/v1/software",
    tags=["software"],
    dependencies=[Depends(require_auth)],
)


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", name.strip().lower()).strip("-")
    return slug or f"sw-{new_ulid()[-6:].lower()}"


def _compute_renewal_reminder_ts(next_renewal_at: str | None) -> str | None:
    if not next_renewal_at:
        return None
    raw = next_renewal_at.strip()[:10]
    try:
        dt = datetime.strptime(raw, "%Y-%m-%d")
        remind_date = (dt - timedelta(days=7)).strftime("%Y-%m-%d")
        return f"{remind_date}T01:00:00+00:00"
    except ValueError:
        return next_renewal_at


def _to_response(sw: SoftwareCatalog) -> SoftwareResponse:
    return SoftwareResponse(
        id=sw.id,
        name=sw.name,
        slug=sw.slug,
        category=sw.category,
        platforms=json.loads(sw.platforms or '["mac"]'),
        status=sw.status,
        official_url=sw.official_url,
        obsidian_note_id=sw.obsidian_note_id,
        account_identifier=sw.account_identifier,
        auth_method=sw.auth_method,
        vault_uri=sw.vault_uri,
        billing_cycle=sw.billing_cycle,
        price_amount=sw.price_amount,
        price_currency=sw.price_currency,
        next_renewal_at=sw.next_renewal_at,
        created_at=sw.created_at,
        updated_at=sw.updated_at,
    )


def _sync_renewal_reminder(db: Session, sw: SoftwareCatalog) -> None:
    remind_ts = _compute_renewal_reminder_ts(sw.next_renewal_at)
    sync_linked_reminder(
        db,
        linked_domain="software",
        linked_entity_id=sw.id,
        title=f"软件续费前 7 天提醒：{sw.name}",
        body=(
            f"到期日 {sw.next_renewal_at} · 周期 {sw.billing_cycle} · "
            f"金额 {sw.price_amount} {sw.price_currency}"
        ),
        trigger_at=remind_ts,
        deep_link="/software",
        severity="critical",
    )


@router.get("", response_model=list[SoftwareResponse])
def list_software(
    category: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
) -> list[SoftwareResponse]:
    stmt = select(SoftwareCatalog).order_by(SoftwareCatalog.name.asc())
    if category and category != "all":
        stmt = stmt.where(SoftwareCatalog.category == category)
    if status_filter and status_filter != "all":
        stmt = stmt.where(SoftwareCatalog.status == status_filter)
    rows = db.scalars(stmt).all()
    return [_to_response(r) for r in rows]


@router.post("", response_model=SoftwareResponse, status_code=status.HTTP_201_CREATED)
async def create_software(
    payload: SoftwareCreate,
    db: Session = Depends(get_db),
) -> SoftwareResponse:
    try:
        assert_no_secrets(
            payload.name,
            payload.account_identifier,
            payload.vault_uri,
            payload.official_url,
        )
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    now = utc_now_iso()
    sw = SoftwareCatalog(
        id=new_ulid("sw"),
        name=payload.name.strip(),
        slug=_slugify(payload.slug or payload.name),
        category=payload.category,
        platforms=json.dumps(payload.platforms, ensure_ascii=False),
        status=payload.status,
        official_url=payload.official_url,
        account_identifier=payload.account_identifier,
        auth_method=payload.auth_method,
        vault_uri=payload.vault_uri,
        billing_cycle=payload.billing_cycle,
        price_amount=payload.price_amount,
        price_currency=payload.price_currency,
        next_renewal_at=payload.next_renewal_at,
        created_at=now,
        updated_at=now,
    )
    db.add(sw)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"软件 slug `{sw.slug}` 已存在",
        ) from exc

    _sync_renewal_reminder(db, sw)
    db.commit()
    db.refresh(sw)
    await event_hub.broadcast("software.updated", {"action": "created", "id": sw.id})
    return _to_response(sw)


@router.patch("/{software_id}", response_model=SoftwareResponse)
async def update_software(
    software_id: str,
    payload: SoftwareUpdate,
    db: Session = Depends(get_db),
) -> SoftwareResponse:
    sw = db.get(SoftwareCatalog, software_id)
    if not sw:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Software not found")

    try:
        assert_no_secrets(
            payload.name,
            payload.account_identifier,
            payload.vault_uri,
            payload.official_url,
        )
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    updates = payload.model_dump(exclude_unset=True)
    if "platforms" in updates and updates["platforms"] is not None:
        sw.platforms = json.dumps(updates.pop("platforms"), ensure_ascii=False)
    for k, v in updates.items():
        setattr(sw, k, v)
    sw.updated_at = utc_now_iso()

    if "next_renewal_at" in updates or "price_amount" in updates or "billing_cycle" in updates:
        _sync_renewal_reminder(db, sw)

    db.commit()
    db.refresh(sw)
    await event_hub.broadcast("software.updated", {"action": "updated", "id": sw.id})
    return _to_response(sw)


@router.delete("/{software_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_software(software_id: str, db: Session = Depends(get_db)) -> None:
    sw = db.get(SoftwareCatalog, software_id)
    if not sw:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Software not found")
    delete_linked_reminders(db, linked_domain="software", linked_entity_id=sw.id)
    db.delete(sw)
    db.commit()
    await event_hub.broadcast("software.updated", {"action": "deleted", "id": software_id})


@router.post("/{software_id}/note")
async def create_software_guide_note(
    software_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    sw = db.get(SoftwareCatalog, software_id)
    if not sw:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Software not found")

    platforms = json.loads(sw.platforms or '["mac"]')
    meta_header = (
        f"# {sw.name} 安装配置与使用指南\n\n"
        f"- **官网**：{sw.official_url or '-'}\n"
        f"- **分类**：`{sw.category}` | **平台**：{', '.join(platforms)}\n"
        f"- **账号脱敏标识**：{sw.account_identifier or '-'} ({sw.auth_method or '-'})\n"
        f"- **密码库跳转 URI**：`{sw.vault_uri or '请在密码管理器中查找'}`\n\n"
    )
    fallback_sections = (
        f"## 1. 安装流程\n\n"
        f"```bash\n# macOS (Homebrew)\nbrew install {sw.slug}\n\n"
        f"# Windows (winget)\nwinget search {sw.name}\n```\n\n"
        f"## 2. 常用配置与初始化\n\n- 待补充核心配置步骤。\n\n"
        f"## 3. 使用 Demo 与速查片段\n\n- 待补充高频命令或技巧。\n"
    )

    generated_by_llm = False
    model_used: str | None = None
    ai_sections = ""
    try:
        llm_res = await complete_default_llm_json(
            system_prompt=(
                "你是资深跨平台效率与开发运维工程师，请为指定软件撰写一份实用、简洁的中文 "
                'Markdown 安装与速查指南。严格返回 JSON：{"markdown": "..."}。\n'
                "要求：\n"
                "1. 不要重复输出一级标题或顶部元数据列表（已自动生成），"
                "直接从 `## 1. 软件简介与核心用途` 开始；\n"
                "2. 依次包含：`## 1. 软件简介与核心用途`、`## 2. 安装与升级方式`"
                "（给出 macOS Homebrew / Windows winget / 官网下载等准确命令）、"
                "`## 3. 首次初始化与推荐配置`、`## 4. 高频使用 Demo / 快捷键速查`、"
                "`## 5. 常见问题与维护建议`；\n"
                "3. 严禁虚构或输出任何真实密码、Token 或 API Key；\n"
                "4. 内容精炼实用，总字数控制在 600~1200 字。"
            ),
            user_prompt=(
                f"软件名称：{sw.name}\n"
                f"分类：{sw.category}\n"
                f"官网：{sw.official_url or '未知'}\n"
                f"目标平台：{', '.join(platforms)}\n"
                f"认证方式：{sw.auth_method or '未知'}\n"
                f"计费方式：{sw.billing_cycle} ({sw.price_amount} {sw.price_currency})"
            ),
            temperature=0.25,
            max_tokens=1800,
            timeout=50.0,
            feature="software_guide",
            source_title=f"软件安装文档 · {sw.name}",
        )
        if llm_res is not None:
            parsed, used_cfg = llm_res
            md = str(parsed.get("markdown") or parsed.get("markdown_body") or "").strip()
            if md:
                ai_sections = md
                generated_by_llm = True
                model_used = " / ".join(
                    p for p in (used_cfg.get("provider_name"), used_cfg.get("model")) if p
                ) or None
    except Exception as exc:
        logger.warning("AI software install guide generation failed, using template: %s", exc)

    body = meta_header + (ai_sections if ai_sections else fallback_sections)
    try:
        doc = obsidian_sync.create_or_append_structured_note(
            db,
            subdir=f"Software/{sw.category}",
            filename=f"{sw.slug}.md",
            doc_type="software",
            title=f"{sw.name} 安装与使用指南",
            body=body,
            tags=["software", sw.category, *platforms],
            related_ids=[sw.id],
            extra_frontmatter={
                "category": sw.category,
                "slug": sw.slug,
                "generated_by_llm": generated_by_llm,
            },
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    sw.obsidian_note_id = doc.id
    sw.updated_at = utc_now_iso()
    db.commit()
    await event_hub.broadcast("obsidian.changed", {"action": "created", "doc_id": doc.id})
    return {
        "doc_id": doc.id,
        "rel_path": doc.rel_path,
        "generated_by_llm": generated_by_llm,
        "model_used": model_used,
    }


@router.post("/{software_id}/dispatch-install")
async def dispatch_install_to_agent(
    software_id: str,
    provider: str = Query(default="antigravity"),
    workspace_path: str = Query(default="~"),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Create a pending-approval Agent session to install/configure this software."""
    sw = db.get(SoftwareCatalog, software_id)
    if not sw:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Software not found")

    now = utc_now_iso()
    prompt_text = (
        f"请协助在本机 macOS 上安装并验证软件 `{sw.name}`（slug: {sw.slug}）。"
        f"官网：{sw.official_url or '无'}。"
        "先检查是否已安装，再按 Homebrew 或官方方式执行安装并输出版本校验结果。"
    )
    sess = AgentSession(
        id=new_ulid("agt"),
        provider=(
            provider
            if provider in {"antigravity", "codex", "codebuddy", "opencode"}
            else "antigravity"
        ),
        workspace_path=workspace_path,
        title=f"安装与配置：{sw.name}",
        status="waiting_approval",
        pending_approval_json=json.dumps(
            {
                "prompt": prompt_text,
                "risk_flags": ["software_install_dispatch"],
                "requested_at": now,
                "dry_run": False,
            },
            ensure_ascii=False,
        ),
        created_at=now,
        updated_at=now,
    )
    db.add(sess)
    db.commit()
    await event_hub.broadcast(
        "agent.approval_required",
        {"session_id": sess.id, "title": sess.title, "provider": sess.provider},
    )
    return {"session_id": sess.id, "status": sess.status, "title": sess.title}
