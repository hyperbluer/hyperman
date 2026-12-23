"""Obsidian Vault bridge API: directory tree, document read/write, and reindex."""

from __future__ import annotations

import asyncio
import json
import tempfile
from pathlib import Path, PurePosixPath
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config as cfg_module
from app.api.auth import _upsert_setting, require_auth
from app.api.ws import event_hub
from app.core.embeddings import hybrid_search_knowledge, reindex_obsidian_vectors
from app.core.obsidian_sync import infer_doc_type, obsidian_sync
from app.core.sanitizer import SensitiveContentError
from app.db.database import get_db
from app.db.models import ObsidianDoc
from app.schemas import (
    ObsidianDocCreate,
    ObsidianDocDetail,
    ObsidianDocUpdate,
    ObsidianFolderCreate,
    ObsidianFolderResponse,
    ObsidianInitLocalRequest,
    ObsidianInitLocalResponse,
    ObsidianTreeNode,
)

_MAX_IMPORT_BYTES = 15 * 1024 * 1024
_IMPORT_TEXT_EXTS = {
    ".md",
    ".markdown",
    ".txt",
    ".csv",
    ".tsv",
    ".json",
    ".yaml",
    ".yml",
    ".xml",
    ".html",
    ".htm",
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".go",
    ".rs",
    ".java",
    ".sql",
    ".sh",
    ".log",
}
_IMPORT_RICH_EXTS = {".pdf", ".docx", ".doc"}

router = APIRouter(
    prefix="/api/v1/obsidian",
    tags=["obsidian"],
    dependencies=[Depends(require_auth)],
)


def _build_tree(
    docs: list[ObsidianDoc],
    folder_rel_paths: list[str] | None = None,
) -> list[ObsidianTreeNode]:
    root_map: dict[str, Any] = {}

    for folder_path in folder_rel_paths or []:
        parts = PurePosixPath(folder_path).parts
        cursor = root_map
        for idx, part in enumerate(parts):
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
        dir_nodes: list[ObsidianTreeNode] = []
        file_nodes: list[ObsidianTreeNode] = []
        total_count = 0
        for key in sorted(mapping.keys(), key=lambda s: s.lower()):
            entry = mapping[key]
            if entry.get("_file"):
                file_nodes.append(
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
                dir_nodes.append(
                    ObsidianTreeNode(
                        name=entry["name"],
                        path=entry["path"],
                        is_dir=True,
                        doc_count=count,
                        children=children,
                    )
                )
                total_count += count
        return dir_nodes + file_nodes, total_count

    tree, _ = convert(root_map)
    return tree


@router.get("/tree")
def get_obsidian_tree(db: Session = Depends(get_db)) -> dict[str, Any]:
    docs = db.scalars(select(ObsidianDoc).order_by(ObsidianDoc.rel_path.asc())).all()
    managed_prefix = cfg_module.settings.obsidian_managed_prefix.strip().strip("/")
    subdirs = obsidian_sync.list_managed_folders()
    folder_rel_paths = [
        f"{managed_prefix}/{sub}" if managed_prefix else sub for sub in subdirs
    ]
    tree = _build_tree(list(docs), folder_rel_paths)
    return {
        "vault_configured": bool(obsidian_sync.vault_root),
        "vault_path": str(obsidian_sync.vault_root) if obsidian_sync.vault_root else "",
        "managed_prefix": managed_prefix,
        "folders": subdirs,
        "total_docs": len(docs),
        "tree": [n.model_dump() for n in tree],
    }


@router.post(
    "/folders",
    response_model=ObsidianFolderResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_obsidian_folder(payload: ObsidianFolderCreate) -> ObsidianFolderResponse:
    try:
        subdir, rel_path = obsidian_sync.create_folder(payload.path)
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    await event_hub.broadcast(
        "obsidian.changed",
        {"action": "folder_created", "path": subdir, "rel_path": rel_path},
    )
    return ObsidianFolderResponse(path=subdir, rel_path=rel_path, created=True)


@router.delete("/folders")
async def delete_obsidian_folder(
    path: str = Query(..., min_length=1),
    recursive: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        res = obsidian_sync.delete_folder(db, path, recursive=recursive)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    await event_hub.broadcast("obsidian.changed", {"action": "folder_deleted", **res})
    return {"ok": True, **res}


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
    try:
        subdir = obsidian_sync.normalize_managed_subdir(payload.subdir or "Notes")
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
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


@router.post(
    "/docs/import",
    response_model=ObsidianDocDetail,
    status_code=status.HTTP_201_CREATED,
)
async def import_obsidian_doc(
    file: UploadFile = File(...),
    subdir: str = Form(default="Notes"),
    title: str | None = Form(default=None),
    tags: str = Form(default=""),
    db: Session = Depends(get_db),
) -> ObsidianDocDetail:
    """Import a local Markdown/TXT/PDF/Word/Code document into a target folder."""
    raw_name = Path(file.filename or "document.md").name
    ext = Path(raw_name).suffix.lower() or ".md"
    if ext not in _IMPORT_TEXT_EXTS and ext not in _IMPORT_RICH_EXTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"暂不支持导入该格式 ({ext})，"
                "支持 Markdown / TXT / PDF / Word / CSV / JSON / 代码文件"
            ),
        )
    try:
        clean_subdir = obsidian_sync.normalize_managed_subdir(subdir or "Notes")
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    data = await file.read()
    if not data:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="上传文件为空")
    if len(data) > _MAX_IMPORT_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="单个导入文档不能超过 15 MB",
        )

    if ext in _IMPORT_RICH_EXTS:
        from app.core.study_engine import extract_document_text

        with tempfile.TemporaryDirectory(prefix="hm_obs_imp_") as tmpdir:
            tmp_file = Path(tmpdir) / f"upload{ext}"
            tmp_file.write_bytes(data)
            extracted, _pages, _st, _err = await asyncio.to_thread(
                extract_document_text, tmp_file
            )
        body_text = (extracted or "").strip()
    else:
        try:
            body_text = data.decode("utf-8")
        except UnicodeDecodeError:
            body_text = data.decode("gb18030", errors="replace")
        body_text = body_text.strip()

    if not body_text:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="未能从文件中读取到可用文本内容",
        )

    # Strip existing YAML frontmatter when importing a .md file so we don't duplicate frontmatter
    extra_tags: list[str] = []
    if ext in {".md", ".markdown"}:
        from app.core.obsidian_sync import parse_markdown_frontmatter

        parsed_fm, stripped_body = parse_markdown_frontmatter(body_text)
        if parsed_fm:
            body_text = stripped_body.strip() or body_text
            fm_tags = parsed_fm.get("tags")
            if isinstance(fm_tags, list):
                extra_tags = [str(t).strip() for t in fm_tags if str(t).strip()]
            if not title and parsed_fm.get("title"):
                title = str(parsed_fm["title"]).strip()

    final_title = (title or "").strip() or Path(raw_name).stem or "导入文档"
    parsed_tags = [t.strip() for t in tags.split(",") if t.strip()]
    doc_type = infer_doc_type(f"{clean_subdir}/{final_title}.md")
    merged_tags = sorted(set(parsed_tags + extra_tags + [doc_type, "imported"]))

    if ext not in {".md", ".markdown"}:
        body_text = f"# {final_title}\n\n> 导入自本地文件：`{raw_name}`\n\n{body_text}\n"

    try:
        created = obsidian_sync.create_or_append_structured_note(
            db,
            subdir=clean_subdir,
            filename=final_title,
            doc_type=doc_type,
            title=final_title,
            body=body_text,
            tags=merged_tags,
            extra_frontmatter={"source_file": raw_name},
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
        {"action": "imported", "doc_id": created.id, "rel_path": created.rel_path},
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


@router.delete("/docs/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_obsidian_doc(doc_id: str, db: Session = Depends(get_db)) -> None:
    doc = db.get(ObsidianDoc, doc_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    try:
        rel_path = obsidian_sync.delete_doc(db, doc)
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    await event_hub.broadcast(
        "obsidian.changed",
        {"action": "deleted", "doc_id": doc_id, "rel_path": rel_path},
    )


@router.post("/reindex")
async def reindex_obsidian(db: Session = Depends(get_db)) -> dict[str, Any]:
    stats = obsidian_sync.reindex_all(db)
    await event_hub.broadcast("obsidian.changed", {"action": "reindexed", **stats})
    return stats


@router.get("/semantic-search")
async def semantic_search_obsidian(
    q: str,
    limit: int = 8,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return await hybrid_search_knowledge(
        db,
        q,
        entity_types=("obsidian",),
        limit=max(1, min(limit, 20)),
    )


@router.post("/reindex-vectors")
async def reindex_obsidian_semantic_vectors(db: Session = Depends(get_db)) -> dict[str, Any]:
    count = await reindex_obsidian_vectors(db)
    return {"ok": True, "indexed": count}
