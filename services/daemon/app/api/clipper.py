"""Web clipper endpoint: fetch URL -> extract Markdown -> AI summary -> Obsidian Clippings/."""

from __future__ import annotations

import re

import httpx
from bs4 import BeautifulSoup
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ai_router import summarize_clipped_article
from app.core.obsidian_sync import obsidian_sync
from app.core.sanitizer import SensitiveContentError
from app.core.url_guard import validate_outbound_url
from app.db.database import get_db
from app.schemas import ClipperRequest, ClipperResponse

router = APIRouter(prefix="/api/v1/clipper", tags=["clipper"], dependencies=[Depends(require_auth)])


def _html_to_markdown(html: str, fallback_title: str) -> tuple[str, str]:
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "noscript", "iframe", "nav", "footer"]):
        tag.decompose()

    title = fallback_title
    if soup.title and soup.title.string and soup.title.string.strip():
        title = soup.title.string.strip()

    main_container = soup.find("article") or soup.find("main") or soup.body or soup
    lines: list[str] = []
    for elem in main_container.find_all(["h1", "h2", "h3", "p", "li", "blockquote", "pre"]):
        text = re.sub(r"\s+", " ", elem.get_text(" ", strip=True)).strip()
        if not text:
            continue
        if elem.name == "h1":
            lines.append(f"# {text}")
        elif elem.name == "h2":
            lines.append(f"## {text}")
        elif elem.name == "h3":
            lines.append(f"### {text}")
        elif elem.name == "li":
            lines.append(f"- {text}")
        elif elem.name == "blockquote":
            lines.append(f"> {text}")
        elif elem.name == "pre":
            lines.append(f"```\n{text}\n```")
        else:
            lines.append(text)

    body = "\n\n".join(lines) if lines else main_container.get_text("\n", strip=True)
    return title, body[:30000]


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
    max_html_bytes = 5 * 1024 * 1024

    try:
        async with httpx.AsyncClient(
            timeout=15.0,
            follow_redirects=False,
            headers={"User-Agent": "HypermanClipper/0.1 (+local-first)"},
        ) as client:
            target_url = safe_url
            for _ in range(4):
                async with client.stream("GET", target_url) as resp:
                    loc = resp.headers.get("location")
                    if resp.status_code in {301, 302, 303, 307, 308} and loc:
                        next_url = str(resp.url.join(loc))
                        target_url = validate_outbound_url(next_url)
                        continue
                    resp.raise_for_status()
                    chunks = bytearray()
                    async for chunk in resp.aiter_bytes(chunk_size=256 * 1024):
                        chunks.extend(chunk)
                        if len(chunks) >= max_html_bytes:
                            break
                    html_text = chunks.decode(resp.encoding or "utf-8", errors="replace")
                    fetched_title, markdown_body = _html_to_markdown(html_text, fetched_title)
                    break
    except Exception as exc:
        markdown_body = f"> 自动抓取正文失败（{exc}），已保留原始链接：\n\n{safe_url}"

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
