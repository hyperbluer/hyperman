"""Web clipper endpoint: fetch URL -> extract Markdown -> AI summary -> Obsidian Clippings/."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ai_router import summarize_clipped_article
from app.core.obsidian_sync import obsidian_sync
from app.core.sanitizer import SensitiveContentError
from app.core.url_guard import validate_outbound_url
from app.core.web_research import fetch_url_content, html_to_clean_markdown
from app.db.database import get_db
from app.schemas import ClipperRequest, ClipperResponse

router = APIRouter(prefix="/api/v1/clipper", tags=["clipper"], dependencies=[Depends(require_auth)])


def _html_to_markdown(html: str, fallback_title: str) -> tuple[str, str]:
    return html_to_clean_markdown(html, fallback_title, max_chars=30000)


async def clip_url_to_obsidian(
    db: Session,
    *,
    url: str,
    title_override: str | None = None,
    extra_tags: list[str] | None = None,
) -> ClipperResponse:
    try:
        safe_url = validate_outbound_url(url)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"不允许剪藏该链接：{exc}",
        ) from exc

    fetched_title = title_override or safe_url
    markdown_body = f"原始链接：{safe_url}"

    fetched = await fetch_url_content(
        safe_url,
        timeout_s=15.0,
        max_html_bytes=5 * 1024 * 1024,
        max_chars=30000,
    )
    if fetched.get("ok"):
        fetched_title = str(fetched.get("title") or fetched_title)
        markdown_body = str(fetched.get("content") or markdown_body)
    else:
        err_msg = fetched.get("error") or "unknown error"
        markdown_body = f"> 自动抓取正文失败（{err_msg}），已保留原始链接：\n\n{safe_url}"

    final_title = title_override or fetched_title
    summary, ai_tags = await summarize_clipped_article(final_title, markdown_body)
    merged_tags = sorted(set((extra_tags or []) + ai_tags + ["clipping"]))

    try:
        doc = obsidian_sync.create_clipping(
            db,
            title=final_title,
            source_url=url,
            summary=summary,
            markdown_body=markdown_body,
            tags=merged_tags,
        )
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    await event_hub.broadcast(
        "obsidian.changed",
        {"action": "clipped", "doc_id": doc.id, "rel_path": doc.rel_path},
    )
    return ClipperResponse(
        doc_id=doc.id,
        rel_path=doc.rel_path,
        title=doc.title,
        summary=summary,
        tags=merged_tags,
    )


@router.post("", response_model=ClipperResponse)
async def create_clipping(
    payload: ClipperRequest,
    db: Session = Depends(get_db),
) -> ClipperResponse:
    return await clip_url_to_obsidian(
        db,
        url=payload.url,
        title_override=payload.title,
        extra_tags=payload.tags,
    )
