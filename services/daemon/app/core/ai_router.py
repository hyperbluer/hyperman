"""Lightweight AI triage & summarization router with unified default LLM & local fallback."""

from __future__ import annotations

import logging
import re
from typing import Any

from app.core.llm_client import complete_default_llm_json

logger = logging.getLogger("hyperman.ai_router")

_URL_RE = re.compile(r"https?://[^\s]+", re.IGNORECASE)


def _heuristic_triage(raw_content: str, content_type: str) -> dict[str, Any]:
    text = raw_content.strip()
    lower = text.lower()
    summary = text[:120] + ("..." if len(text) > 120 else "")

    if content_type == "url" or _URL_RE.match(text):
        url_match = _URL_RE.search(text)
        return {
            "summary": f"网页链接剪藏: {summary}",
            "suggested_type": "clipping",
            "suggested_payload": {
                "url": url_match.group(0) if url_match else text,
                "tags": ["clipping", "reading"],
            },
        }

    if any(k in lower for k in ["买", "股票", "a股", "财报", "研报", "持仓", "nvda", "茅台"]):
        return {
            "summary": summary,
            "suggested_type": "investing",
            "suggested_payload": {"title": text[:60], "tags": ["investing"]},
        }

    if any(k in lower for k in ["商业", "客户", "合作", "变现", "mvp", "项目"]):
        return {
            "summary": summary,
            "suggested_type": "business",
            "suggested_payload": {"title": text[:60], "tags": ["business"]},
        }

    if any(k in lower for k in ["安装", "brew", "配置", "软件", "cli", "插件"]):
        return {
            "summary": summary,
            "suggested_type": "software",
            "suggested_payload": {"title": text[:60], "tags": ["software"]},
        }

    priority = 1 if any(k in lower for k in ["紧急", "今天", "马上", "尽快", "p0", "urgent"]) else 2
    return {
        "summary": summary,
        "suggested_type": "todo",
        "suggested_payload": {
            "title": text.splitlines()[0][:80],
            "priority": priority,
            "tags": ["inbox"],
        },
    }


async def triage_inbox_item(raw_content: str, content_type: str) -> dict[str, Any]:
    """Classify an inbox item via the configured default LLM provider, else local heuristics."""
    prompt = (
        "Classify the following personal inbox capture into one of: "
        "todo, clipping, investing, business, software, agent.\n"
        "Return strict JSON ONLY (no markdown prose) with keys: "
        "summary (<=80 chars Chinese), suggested_type, "
        "suggested_payload (object with title, priority 0-3, tags array).\n\n"
        f"Content ({content_type}):\n{raw_content[:2000]}"
    )
    try:
        first_line = raw_content.strip().splitlines()[0][:100] if raw_content.strip() else "Inbox"
        res = await complete_default_llm_json(
            system_prompt="You are a concise personal triage assistant. Output strict JSON only.",
            user_prompt=prompt,
            temperature=0.1,
            max_tokens=600,
            timeout=45.0,
            feature="inbox_triage",
            source_title=first_line,
        )
        if res is None:
            return _heuristic_triage(raw_content, content_type)
        parsed, _cfg = res
        return {
            "summary": str(parsed.get("summary") or raw_content[:100]),
            "suggested_type": str(parsed.get("suggested_type") or "todo"),
            "suggested_payload": (
                parsed.get("suggested_payload")
                if isinstance(parsed.get("suggested_payload"), dict)
                else {}
            ),
        }
    except Exception as exc:
        logger.warning("AI triage API failed, falling back to heuristics: %s", exc)
        return _heuristic_triage(raw_content, content_type)


async def summarize_clipped_article(title: str, markdown_body: str) -> tuple[str, list[str]]:
    """Generate 3 bullet takeaways + tags for a clipped webpage via default LLM, else fallback."""
    clean_lines = [line.strip() for line in markdown_body.splitlines() if line.strip()]
    fallback_summary = " ".join(clean_lines[:3])[:260] or title
    fallback_tags = ["clipping"]

    try:
        res = await complete_default_llm_json(
            system_prompt=(
                "Summarize the article in Chinese with 3 concise bullet points "
                "and 2-4 lowercase tags. Return strict JSON ONLY: "
                "{summary: string, tags: string[]}."
            ),
            user_prompt=f"Title: {title}\n\n{markdown_body[:4000]}",
            temperature=0.2,
            max_tokens=900,
            timeout=45.0,
            feature="clipper_summary",
            source_title=title[:120],
        )
        if res is None:
            return fallback_summary, fallback_tags
        parsed, _cfg = res
        summary = str(parsed.get("summary") or fallback_summary)
        raw_tags = parsed.get("tags")
        tags = (
            [str(t).strip() for t in raw_tags if str(t).strip()]
            if isinstance(raw_tags, list)
            else []
        )
        return summary, (tags or fallback_tags)
    except Exception as exc:
        logger.warning("AI summarize failed, using fallback: %s", exc)
        return fallback_summary, fallback_tags
