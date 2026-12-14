"""Obsidian Vault bridge API: directory tree, document read/write, and reindex."""

from __future__ import annotations

import json
from pathlib import Path, PurePosixPath
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config as cfg_module
from app.api.auth import _upsert_setting, require_auth
from app.api.ws import event_hub
from app.core.obsidian_sync import infer_doc_type, obsidian_sync
from app.core.sanitizer import SensitiveContentError
from app.db.database import get_db
from app.db.models import ObsidianDoc
from app.schemas import (
    ObsidianDocCreate,
    ObsidianDocDetail,
    ObsidianDocUpdate,
    ObsidianInitLocalRequest,
    ObsidianInitLocalResponse,
    ObsidianTreeNode,
)

router = APIRouter(
    prefix="/api/v1/obsidian",
    tags=["obsidian"],
    dependencies=[Depends(require_auth)],
)


def _build_tree(docs: list[ObsidianDoc]) -> list[ObsidianTreeNode]:
    root_map: dict[str, Any] = {}

    for doc in docs:
        parts = PurePosixPath(doc.rel_path).parts
        cursor = root_map
        for idx, part in enumerate(parts):
            is_last = idx == len(parts) - 1
            if is_last:
                cursor[part] = {
                    "_file": True,
                    "name": part,
                    "path": doc.rel_path,
                    "doc_id": doc.id,
                    "doc_type": doc.doc_type,
                }
            else:
                node = cursor.setdefault(
                    part,
                    {
                        "_file": False,
                        "name": part,
                        "path": "/".join(parts[: idx + 1]),
                        "children": {},
                    },
                )
                cursor = node["children"]

    def convert(mapping: dict[str, Any]) -> tuple[list[ObsidianTreeNode], int]:
        nodes: list[ObsidianTreeNode] = []
        total_count = 0
        for key in sorted(mapping.keys()):
            entry = mapping[key]
            if entry.get("_file"):
                nodes.append(
                    ObsidianTreeNode(
                        name=entry["name"],
                        path=entry["path"],
                        is_dir=False,
                        doc_id=entry["doc_id"],
                        doc_type=entry["doc_type"],
                        doc_count=1,
                    )
                )
                total_count += 1
            else:
                children, count = convert(entry["children"])
                nodes.append(
                    ObsidianTreeNode(
                        name=entry["name"],
                        path=entry["path"],
                        is_dir=True,
                        doc_count=count,
                        children=children,
                    )
                )
                total_count += count
        return nodes, total_count

    tree, _ = convert(root_map)
    return tree


@router.get("/tree")
def get_obsidian_tree(db: Session = Depends(get_db)) -> dict[str, Any]:
    docs = db.scalars(select(ObsidianDoc).order_by(ObsidianDoc.rel_path.asc())).all()
    tree = _build_tree(list(docs))
    return {
        "vault_configured": bool(obsidian_sync.vault_root),
        "vault_path": str(obsidian_sync.vault_root) if obsidian_sync.vault_root else "",
        "total_docs": len(docs),
        "tree": [n.model_dump() for n in tree],
    }


@router.post("/init-local", response_model=ObsidianInitLocalResponse)
async def init_local_markdown_vault(
    payload: ObsidianInitLocalRequest | None = None,
    db: Session = Depends(get_db),
) -> ObsidianInitLocalResponse:
    """Enable a standalone local Markdown notes folder (no Obsidian app required)."""
    raw_path = (payload.path if payload else None) or ""
    if raw_path.strip():
        target_vault = Path(raw_path.strip()).expanduser().resolve()
    else:
        target_vault = (cfg_module.settings.hyperman_home / "notes").resolve()

    try:
        target_vault.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"无法创建本地笔记目录：{exc}",
        ) from exc

    cfg_module.settings.obsidian_vault_path = str(target_vault)
    # Keep obsidian_sync's module reference aligned during tests/runtime
    from app.core import obsidian_sync as obsidian_sync_module

    obsidian_sync_module.settings.obsidian_vault_path = str(target_vault)
    _upsert_setting(db, "obsidian_vault_path", str(target_vault))
    db.commit()

    managed = obsidian_sync.ensure_managed_dirs()
    if not managed:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to initialize managed Markdown directories",
        )

    existing_md = list(managed.rglob("*.md"))
    created_welcome = False
    if not existing_md:
        obsidian_sync.create_or_append_structured_note(
            db,
            subdir="Notes",
            filename="Welcome-Local-Markdown",
            doc_type="note",
            title="欢迎使用本地 Markdown 知识库",
            body=(
                "# 欢迎使用本地 Markdown 知识库\n\n"
                "当前已启用纯本地文件夹模式（无需安装 Obsidian 即可正常使用）。\n\n"
                "- 所有笔记均以标准 `.md` + YAML Frontmatter 存储在本地磁盘，数据完全归你所有。\n"
                "- 支持在 Hyperman 内直接新建、预览、分屏编辑、全文检索与网页剪藏。\n"
                "- 日后若安装 Obsidian，只需在 Obsidian 中选择「打开本地仓库」并指向此目录，"
                "所有历史笔记、双链与标签即可无缝继承。\n"
            ),
            tags=["welcome", "local-markdown"],
        )
        created_welcome = True

    obsidian_sync.start()
    stats = obsidian_sync.reindex_all(db)
    await event_hub.broadcast(
        "obsidian.changed",
        {"action": "initialized_local", "vault_path": str(target_vault), **stats},
    )
    return ObsidianInitLocalResponse(
        vault_path=str(target_vault),
        managed_path=str(managed),
        indexed=int(stats.get("indexed", 0)),
        created_welcome=created_welcome,
    )


@router.post("/docs", response_model=ObsidianDocDetail, status_code=status.HTTP_201_CREATED)
async def create_obsidian_doc(
    payload: ObsidianDocCreate,
    db: Session = Depends(get_db),
) -> ObsidianDocDetail:
    subdir = (payload.subdir or "Notes").strip().strip("/") or "Notes"
    if ".." in PurePosixPath(subdir).parts:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid target folder",
        )
    doc_type = infer_doc_type(f"{subdir}/{payload.title}.md")
    initial_body = payload.body if payload.body.strip() else f"# {payload.title.strip()}\n\n"
    try:
        created = obsidian_sync.create_or_append_structured_note(
            db,
            subdir=subdir,
            filename=payload.title.strip(),
            doc_type=doc_type,
            title=payload.title.strip(),
            body=initial_body,
            tags=payload.tags or [doc_type],
            append_if_exists=False,
        )
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    fm, body = obsidian_sync.read_doc_content(created)
    await event_hub.broadcast(
        "obsidian.changed",
        {"action": "created", "doc_id": created.id, "rel_path": created.rel_path},
    )
    return ObsidianDocDetail(
        id=created.id,
        rel_path=created.rel_path,
        doc_type=created.doc_type,
        title=created.title,
        tags=json.loads(created.tags or "[]"),
        frontmatter=fm,
        body=body,
        updated_at=created.updated_at,
    )


@router.get("/docs/{doc_id}", response_model=ObsidianDocDetail)
def get_obsidian_doc(doc_id: str, db: Session = Depends(get_db)) -> ObsidianDocDetail:
    doc = db.get(ObsidianDoc, doc_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    frontmatter, body = obsidian_sync.read_doc_content(doc)
    return ObsidianDocDetail(
        id=doc.id,
        rel_path=doc.rel_path,
        doc_type=doc.doc_type,
        title=doc.title,
        tags=json.loads(doc.tags or "[]"),
        frontmatter=frontmatter,
        body=body,
        updated_at=doc.updated_at,
    )


@router.put("/docs/{doc_id}", response_model=ObsidianDocDetail)
async def update_obsidian_doc(
    doc_id: str,
    payload: ObsidianDocUpdate,
    db: Session = Depends(get_db),
) -> ObsidianDocDetail:
    doc = db.get(ObsidianDoc, doc_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    try:
        updated, fm, body = obsidian_sync.update_doc(
            db,
            doc,
            title=payload.title,
            tags=payload.tags,
            frontmatter_patch=payload.frontmatter_patch,
            body=payload.body,
        )
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except (RuntimeError, FileNotFoundError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    await event_hub.broadcast(
        "obsidian.changed",
        {"action": "updated", "doc_id": updated.id, "rel_path": updated.rel_path},
    )
    return ObsidianDocDetail(
        id=updated.id,
        rel_path=updated.rel_path,
        doc_type=updated.doc_type,
        title=updated.title,
        tags=json.loads(updated.tags or "[]"),
        frontmatter=fm,
        body=body,
        updated_at=updated.updated_at,
    )


@router.post("/reindex")
async def reindex_obsidian(db: Session = Depends(get_db)) -> dict[str, Any]:
    stats = obsidian_sync.reindex_all(db)
    await event_hub.broadcast("obsidian.changed", {"action": "reindexed", **stats})
    return {"status": "ok", **stats}
