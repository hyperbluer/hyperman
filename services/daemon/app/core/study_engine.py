"""Lightweight K12 Study Companion engine: PDF/Word indexer, targeted quiz generator & AI tutor."""

from __future__ import annotations

import base64
import hashlib
import html as html_lib
import json
import logging
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config as cfg_module
from app.core.ids import new_ulid, utc_now_iso
from app.core.llm_client import (
    complete_default_llm_json,
    complete_default_llm_vision,
    get_llm_feature_routing,
    resolve_default_llm_config,
)
from app.db.models import Reminder, StudyMaterial, StudyMistake, StudyProfile, StudyQuiz

logger = logging.getLogger("hyperman.study")

DEFAULT_SUBJECTS = ["语文", "数学", "英语"]
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".heic"}
SUPPORTED_EXTS = {".pdf", ".docx", ".doc", ".txt", ".md", ".rtf", *IMAGE_EXTS}
IGNORE_FILENAMES = {"使用说明.txt", "readme.txt", "readme.md"}

GRADE_OPTIONS: dict[str, list[str]] = {
    "primary": [
        "小学一年级",
        "小学二年级",
        "小学三年级",
        "小学四年级",
        "小学五年级",
        "小学六年级",
    ],
    "junior": [
        "初中七年级（初一）",
        "初中八年级（初二）",
        "初中九年级（初三）",
    ],
}

_TOPIC_PATTERNS = [
    re.compile(r"第[一二三四五六七八九十\d]+(?:单元|章|课|讲|周)"),
    re.compile(
        r"(期中|期末|月考|单元测试|口算|竖式|应用题|计算|小数|分数|百分数|方程|几何|"
        r"三角形|面积|体积|因数|倍数|比例|函数|不等式|全等|相似|勾股|"
        r"阅读理解|古诗|文言文|默写|拼音|生字|词语|病句|仿写|作文|修辞|"
        r"单词|语法|完形填空|听力|时态|过去式|现在完成时|被动语态|从句|音标)"
    ),
]

_QUESTION_SPLIT_RE = re.compile(
    r"(?:^|\n)\s*(?:(?:\d{1,2}|[一二三四五六七八九十]+)[\.、\)）]\s+|（\d{1,2}）\s*)"
)


def default_materials_dir() -> Path:
    return cfg_module.settings.hyperman_home / "study_materials"


def resolve_materials_dir(profile: StudyProfile | None = None) -> tuple[Path, bool]:
    if profile and profile.materials_dir and profile.materials_dir.strip():
        return Path(profile.materials_dir.strip()).expanduser(), True
    return default_materials_dir(), False


def parse_subjects(subjects_json: str | None) -> list[str]:
    if not subjects_json:
        return list(DEFAULT_SUBJECTS)
    try:
        parsed = json.loads(subjects_json)
        if isinstance(parsed, list):
            cleaned = [str(s).strip() for s in parsed if str(s).strip()]
            if cleaned:
                return cleaned
    except json.JSONDecodeError:
        pass
    return list(DEFAULT_SUBJECTS)


def ensure_subject_folders(base_dir: Path, subjects: list[str]) -> None:
    base_dir.mkdir(parents=True, exist_ok=True)
    for subj in subjects:
        safe = subj.replace("/", "_").replace("\\", "_").strip()
        if safe:
            (base_dir / safe).mkdir(parents=True, exist_ok=True)
    readme = base_dir / "使用说明.txt"
    if not readme.exists():
        readme.write_text(
            "Hyperman K12 学习资料目录\n"
            "========================\n"
            "请将学校或老师发送的 PDF / Word (.docx/.doc) / TXT / Markdown 试卷或讲义，\n"
            "直接放入对应的学科子目录（如 语文/、数学/、英语/）中，\n"
            "然后在 Hyperman「学习辅导 → 资料库」点击「扫描文件夹」即可完成本地免费索引。\n",
            encoding="utf-8",
        )


def ensure_default_study_profile(db: Session) -> StudyProfile:
    existing = db.scalar(
        select(StudyProfile).order_by(StudyProfile.is_active.desc(), StudyProfile.created_at.asc())
    )
    if existing:
        base_dir, _ = resolve_materials_dir(existing)
        ensure_subject_folders(base_dir, parse_subjects(existing.subjects_json))
        return existing

    now = utc_now_iso()
    profile = StudyProfile(
        id=new_ulid("stu"),
        name="小朋友",
        stage="primary",
        grade="小学五年级",
        subjects_json=json.dumps(DEFAULT_SUBJECTS, ensure_ascii=False),
        materials_dir=None,
        is_active=1,
        created_at=now,
        updated_at=now,
    )
    db.add(profile)
    db.commit()
    db.refresh(profile)
    ensure_subject_folders(default_materials_dir(), DEFAULT_SUBJECTS)
    return profile


def get_active_study_profile(db: Session, profile_id: str | None = None) -> StudyProfile:
    if profile_id:
        found = db.get(StudyProfile, profile_id)
        if found:
            return found
    return ensure_default_study_profile(db)


# --- Local PDF / Word / Text Extraction (0 Token Cost) ---


def _clean_utf8_text(text: str | None) -> str:
    """Strip NUL bytes and lone UTF-16 surrogates (e.g. \\ud835 from PDF math fonts)."""
    if not text:
        return ""
    return text.replace("\x00", "").encode("utf-8", errors="ignore").decode("utf-8")


def _extract_pdf_text(path: Path) -> tuple[str, int]:
    reader = PdfReader(str(path))
    page_count = len(reader.pages)
    parts: list[str] = []
    for idx, page in enumerate(reader.pages[:60]):
        try:
            txt = _clean_utf8_text(page.extract_text()).strip()
            if txt:
                parts.append(f"[第{idx + 1}页]\n{txt}")
        except Exception as exc:
            logger.debug("PDF page %d extract error (%s): %s", idx + 1, path.name, exc)
    return "\n\n".join(parts).strip(), page_count


def _extract_docx_text(path: Path) -> str:
    """Extract paragraphs and tables in reading order from .docx via stdlib zipfile + XML."""
    w_ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    blocks: list[str] = []
    with zipfile.ZipFile(path, "r") as zf:
        if "word/document.xml" not in zf.namelist():
            return ""
        root = ET.fromstring(zf.read("word/document.xml"))

    body = root.find(f"{w_ns}body")
    if body is None:
        return ""

    def _para_text(p_elem: ET.Element) -> str:
        chunks: list[str] = []
        for node in p_elem.iter():
            if node.tag == f"{w_ns}t" and node.text:
                chunks.append(node.text)
            elif node.tag == f"{w_ns}tab":
                chunks.append("\t")
            elif node.tag == f"{w_ns}br":
                chunks.append("\n")
        return "".join(chunks).strip()

    for child in body:
        if child.tag == f"{w_ns}p":
            txt = _para_text(child)
            if txt:
                blocks.append(txt)
        elif child.tag == f"{w_ns}tbl":
            for tr in child.findall(f".//{w_ns}tr"):
                cells = []
                for tc in tr.findall(f"{w_ns}tc"):
                    cell_lines = [_para_text(p) for p in tc.findall(f".//{w_ns}p")]
                    cell_str = " ".join(x for x in cell_lines if x).strip()
                    cells.append(cell_str)
                if any(cells):
                    blocks.append(" | ".join(cells))
    return "\n".join(blocks).strip()


def _extract_legacy_doc_text(path: Path) -> str:
    textutil = shutil.which("textutil")
    if not textutil:
        raise RuntimeError("当前系统不支持直接解析旧版 .doc，请另存为 .docx 或 .pdf")
    proc = subprocess.run(
        [textutil, "-convert", "txt", "-stdout", str(path)],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or f"textutil exited with {proc.returncode}")
    return proc.stdout.strip()


def _extract_plain_text(path: Path) -> str:
    raw = path.read_bytes()
    for enc in ("utf-8", "utf-8-sig", "gb18030", "latin-1"):
        try:
            return raw.decode(enc).strip()
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace").strip()


def _find_ocr_binary() -> Path | None:
    """Locate the native macOS Apple Vision OCR helper (`hyperman-ocr`)."""
    candidates: list[Path] = []
    if getattr(sys, "frozen", False):
        candidates.append(Path(sys.executable).resolve().parent / "hyperman-ocr")
    candidates.append(Path(__file__).resolve().parents[2] / "bin" / "hyperman-ocr")
    for cand in candidates:
        if cand.exists() and cand.is_file():
            return cand
    found = shutil.which("hyperman-ocr")
    return Path(found) if found else None


def _run_macos_vision_ocr(path: Path, max_pages: int = 20) -> tuple[str, int | None, str | None]:
    """Run free offline macOS Vision OCR on a scanned PDF or image."""
    ocr_bin = _find_ocr_binary()
    if ocr_bin is None:
        return "", None, None
    try:
        proc = subprocess.run(
            [str(ocr_bin), "ocr", str(path), "--max-pages", str(max_pages)],
            capture_output=True,
            text=True,
            timeout=90,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout.strip():
            return "", None, proc.stderr.strip() or f"hyperman-ocr exited {proc.returncode}"
        data = json.loads(proc.stdout.strip())
        if not data.get("ok"):
            return "", None, str(data.get("error") or "OCR failed")
        return (
            str(data.get("text") or "").strip(),
            int(data.get("page_count") or 1),
            None,
        )
    except Exception as exc:
        logger.debug("macOS Vision OCR failed for %s: %s", path.name, exc)
        return "", None, str(exc)[:200]


def extract_document_text(path: Path) -> tuple[str, int | None, str, str | None]:
    """Return (text, page_count, parse_status, parse_error)."""
    ext = path.suffix.lower()
    try:
        if ext == ".pdf":
            text, page_count = _extract_pdf_text(path)
            if len(text.strip()) < 25 and page_count > 0:
                ocr_text, ocr_pages, ocr_err = _run_macos_vision_ocr(path, max_pages=20)
                if ocr_text.strip():
                    return ocr_text[:80000], (ocr_pages or page_count), "ok", None
                hint = (
                    "检测到扫描图片版 PDF，请点击资料卡片的「AI 视觉精解」使用多模态模型识别题目"
                    if not ocr_err
                    else f"本地 OCR 未提取到文本（{ocr_err}），可点击「AI 视觉精解」识别"
                )
                return "", page_count, "empty_scanned", hint
            return text[:80000], page_count, "ok", None

        if ext in IMAGE_EXTS:
            ocr_text, _, ocr_err = _run_macos_vision_ocr(path, max_pages=1)
            if ocr_text.strip():
                return ocr_text[:80000], 1, "ok", None
            hint = (
                "未自动识别出图片文字，可点击「AI 视觉精解」用多模态大模型还原题目与公式"
                if not ocr_err
                else f"本地 OCR 识别为空（{ocr_err}），可点击「AI 视觉精解」"
            )
            return "", 1, "empty_scanned", hint

        if ext == ".docx":
            text = _extract_docx_text(path)
            if not text.strip():
                return "", None, "empty_scanned", "Word 文档中未检测到正文文本（可能仅包含图片）"
            return text[:80000], None, "ok", None
        if ext in {".doc", ".rtf"}:
            text = _extract_legacy_doc_text(path)
            return text[:80000], None, ("ok" if text else "empty_scanned"), None
        text = _extract_plain_text(path)
        return text[:80000], None, ("ok" if text else "empty_scanned"), None
    except Exception as exc:
        return "", None, "error", str(exc)[:300]


def resolve_material_file_path(db: Session, material: StudyMaterial) -> Path:
    profile = get_active_study_profile(db, material.profile_id)
    base_dir, _ = resolve_materials_dir(profile)
    base_resolved = base_dir.resolve()
    target = (base_resolved / material.rel_path).resolve()
    if not target.is_relative_to(base_resolved):
        raise ValueError("Invalid material path")
    if not target.exists() or not target.is_file():
        raise FileNotFoundError(f"原文件不存在：{material.rel_path}")
    return target


def _collect_images_for_vision(path: Path, max_pages: int = 8) -> list[tuple[bytes, str]]:
    """Collect JPEG/PNG page images for a PDF or image file for multimodal LLM vision parsing."""
    ext = path.suffix.lower()
    if ext in IMAGE_EXTS:
        if ext == ".heic" and shutil.which("sips"):
            with tempfile.TemporaryDirectory() as tmp:
                out_jpg = Path(tmp) / "converted.jpg"
                proc = subprocess.run(
                    ["sips", "-s", "format", "jpeg", str(path), "--out", str(out_jpg)],
                    capture_output=True,
                    timeout=15,
                    check=False,
                )
                if proc.returncode == 0 and out_jpg.exists():
                    return [(out_jpg.read_bytes(), "image/jpeg")]
        mime = mimetypes.guess_type(str(path))[0] or "image/jpeg"
        if mime not in {"image/jpeg", "image/png", "image/webp", "image/gif"}:
            mime = "image/jpeg"
        return [(path.read_bytes(), mime)]

    if ext == ".pdf":
        ocr_bin = _find_ocr_binary()
        if ocr_bin is not None:
            with tempfile.TemporaryDirectory() as tmp:
                proc = subprocess.run(
                    [str(ocr_bin), "render-pdf", str(path), tmp, "--max-pages", str(max_pages)],
                    capture_output=True,
                    text=True,
                    timeout=60,
                    check=False,
                )
                if proc.returncode == 0 and proc.stdout.strip():
                    try:
                        data = json.loads(proc.stdout.strip())
                        files = data.get("files") or []
                        imgs = [
                            (Path(f).read_bytes(), "image/jpeg")
                            for f in files
                            if Path(f).exists()
                        ]
                        if imgs:
                            return imgs
                    except Exception:
                        pass

        # Cross-platform renderer via pypdfium2 (Windows / Linux)
        rendered_imgs = _render_pdf_pages_with_pypdfium2(path, max_pages=max_pages)
        if rendered_imgs:
            return rendered_imgs

        # Cross-platform fallback (Linux/Docker): extract embedded images directly via pypdf
        reader = PdfReader(str(path))
        imgs: list[tuple[bytes, str]] = []
        for page in reader.pages[:max_pages]:
            try:
                for img_obj in page.images:
                    if len(imgs) >= max_pages:
                        break
                    name = (img_obj.name or "").lower()
                    mime = "image/png" if name.endswith(".png") else "image/jpeg"
                    imgs.append((img_obj.data, mime))
            except Exception:
                continue
        return imgs

    return []


async def parse_material_with_ai_vision(
    db: Session,
    material: StudyMaterial,
    max_pages: int = 8,
) -> StudyMaterial:
    """Use the configured default multimodal LLM to accurately transcribe scanned PDFs or images."""
    file_path = resolve_material_file_path(db, material)
    ext = file_path.suffix.lower()
    if ext not in {".pdf", *IMAGE_EXTS}:
        raise ValueError("AI 视觉精解仅支持 PDF 与图片（JPG/PNG/WEBP/HEIC）资料")

    images = _collect_images_for_vision(file_path, max_pages=max_pages)
    if not images:
        raise RuntimeError("未能从该 PDF/图片中提取出可识别的页面图像")

    system_prompt = (
        "你是一位严谨的中国 K12 教研录题专家，"
        "请忠实、完整地将试卷或习题图片中的文字与题目转录为清晰文本：\n"
        "1. 保留完整题号、小题编号、选择题选项、填空括号与阅读材料。\n"
        "2. 数学公式、分数（如 3/4）、乘除号（×、÷）、小数点、单位、竖式或几何条件"
        "务必准确还原，绝不自行篡改数字。\n"
        "3. 去除页眉页脚、装订线和无关水印；若题目附带图形/示意图，"
        "请用【配图说明：...】简要描述关键几何/图示信息。\n"
        "4. 直接输出整理后的纯文本题目内容，不要附加多余开场白。"
    )

    # Batch up to 4 pages per vision request for speed & high accuracy
    batch_size = 4
    collected_parts: list[str] = []
    for start in range(0, len(images), batch_size):
        batch = images[start : start + batch_size]
        page_range = (
            f"第 {start + 1} 页"
            if len(batch) == 1
            else f"第 {start + 1}~{start + len(batch)} 页"
        )
        prompt = (
            f"请精准识别并整理这份「{material.subject}」学习资料《{material.title}》的{page_range}全部题目与正文内容。"
        )
        text_out, _cfg = await complete_default_llm_vision(
            system_prompt=system_prompt,
            user_prompt=prompt,
            images=batch,
            temperature=0.1,
            max_tokens=2800,
            timeout=90.0,
            feature="study_vision",
            source_title=f"{material.subject}视觉精解 · {material.title} ({page_range})",
        )
        if text_out.strip():
            collected_parts.append(f"[{page_range} · AI 视觉精解]\n{text_out.strip()}")

    final_text = "\n\n".join(collected_parts).strip()
    if not final_text:
        raise RuntimeError(
            "多模态模型未返回识别文本，请确认当前默认模型支持视觉输入"
            "（如 Gemini / GPT-4o / Claude / Qwen-VL）"
        )

    topics, summary = extract_topics_and_summary(material.title, final_text)
    material.extracted_text = final_text[:80000]
    material.topics_json = json.dumps(topics, ensure_ascii=False)
    material.summary = summary
    material.parse_status = "ok"
    material.parse_error = None
    material.updated_at = utc_now_iso()
    db.commit()
    db.refresh(material)
    return material


# --- Rich Word / Text HTML Preview Renderer ---


def _render_docx_to_html(path: Path) -> str:
    """Render .docx paragraphs, headings, bold/italic, tables & embedded images into HTML."""
    w_ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    r_ns = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
    a_ns = "{http://schemas.openxmlformats.org/drawingml/2006/main}"

    with zipfile.ZipFile(path, "r") as zf:
        names = set(zf.namelist())
        if "word/document.xml" not in names:
            return "<p>（空的 Word 文档）</p>"

        # Map relationship ID -> embedded image data URI
        rel_images: dict[str, str] = {}
        rels_path = "word/_rels/document.xml.rels"
        if rels_path in names:
            try:
                rels_root = ET.fromstring(zf.read(rels_path))
                for rel in rels_root:
                    rid = rel.attrib.get("Id", "")
                    target = rel.attrib.get("Target", "")
                    if not rid or not target:
                        continue
                    media_entry = f"word/{target.lstrip('/')}"
                    if media_entry in names and media_entry.startswith("word/media/"):
                        mime = mimetypes.guess_type(media_entry)[0] or "image/png"
                        if mime.startswith("image/"):
                            raw_img = zf.read(media_entry)
                            if len(raw_img) <= 3 * 1024 * 1024:
                                b64 = base64.b64encode(raw_img).decode("ascii")
                                rel_images[rid] = f"data:{mime};base64,{b64}"
            except Exception:
                pass

        root = ET.fromstring(zf.read("word/document.xml"))

    body = root.find(f"{w_ns}body")
    if body is None:
        return "<p>（无法读取 Word 正文）</p>"

    def _render_paragraph(p_elem: ET.Element) -> str:
        # Check heading style
        tag = "p"
        p_pr = p_elem.find(f"{w_ns}pPr")
        if p_pr is not None:
            p_style = p_pr.find(f"{w_ns}pStyle")
            if p_style is not None:
                val = (p_style.attrib.get(f"{w_ns}val") or "").lower()
                if "heading1" in val or val in {"1", "title"}:
                    tag = "h1"
                elif "heading2" in val or val == "2":
                    tag = "h2"
                elif "heading3" in val or val == "3":
                    tag = "h3"

        parts: list[str] = []
        for child in p_elem:
            if child.tag == f"{w_ns}r":
                r_pr = child.find(f"{w_ns}rPr")
                is_bold = r_pr is not None and r_pr.find(f"{w_ns}b") is not None
                is_italic = r_pr is not None and r_pr.find(f"{w_ns}i") is not None
                run_buf: list[str] = []
                for sub in child:
                    if sub.tag == f"{w_ns}t" and sub.text:
                        run_buf.append(html_lib.escape(sub.text))
                    elif sub.tag == f"{w_ns}tab":
                        run_buf.append("&emsp;")
                    elif sub.tag == f"{w_ns}br":
                        run_buf.append("<br/>")
                    elif sub.tag == f"{w_ns}drawing":
                        for blip in sub.findall(f".//{a_ns}blip"):
                            embed_id = blip.attrib.get(f"{r_ns}embed", "")
                            if embed_id in rel_images:
                                img_style = (
                                    "max-width:100%;height:auto;"
                                    "margin:6px 0;border-radius:4px;"
                                )
                                run_buf.append(
                                    f'<img src="{rel_images[embed_id]}" style="{img_style}" />'
                                )
                chunk = "".join(run_buf)
                if chunk:
                    if is_bold:
                        chunk = f"<strong>{chunk}</strong>"
                    if is_italic:
                        chunk = f"<em>{chunk}</em>"
                    parts.append(chunk)
        inner = "".join(parts).strip()
        if not inner:
            return ""
        return f"<{tag}>{inner}</{tag}>"

    html_blocks: list[str] = []
    for child in body:
        if child.tag == f"{w_ns}p":
            rendered = _render_paragraph(child)
            if rendered:
                html_blocks.append(rendered)
        elif child.tag == f"{w_ns}tbl":
            rows_html: list[str] = []
            for tr in child.findall(f"{w_ns}tr"):
                cells_html: list[str] = []
                for tc in tr.findall(f"{w_ns}tc"):
                    cell_parts = [_render_paragraph(p) for p in tc.findall(f"{w_ns}p")]
                    cell_inner = "".join(x for x in cell_parts if x) or "&nbsp;"
                    cells_html.append(f"<td>{cell_inner}</td>")
                if cells_html:
                    rows_html.append(f"<tr>{''.join(cells_html)}</tr>")
            if rows_html:
                html_blocks.append(f"<table><tbody>{''.join(rows_html)}</tbody></table>")

    return "\n".join(html_blocks) or "<p>（文档暂无可预览内容）</p>"


def render_material_preview_html(db: Session, material: StudyMaterial) -> str:
    """Wrap Word/Text document into a clean, print-like standalone HTML page for iframe srcDoc."""
    file_path = resolve_material_file_path(db, material)
    ext = file_path.suffix.lower()

    if ext == ".docx":
        body_html = _render_docx_to_html(file_path)
    elif ext in {".doc", ".rtf"} and shutil.which("textutil"):
        proc = subprocess.run(
            ["textutil", "-convert", "html", "-stdout", str(file_path)],
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout
        body_html = f"<pre>{html_lib.escape(material.extracted_text or '')}</pre>"
    else:
        raw_txt = material.extracted_text or _extract_plain_text(file_path)
        body_html = f"<pre>{html_lib.escape(raw_txt)}</pre>"

    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  body {{
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #0f172a;
    background: #ffffff;
    max-width: 780px;
    margin: 0 auto;
    padding: 28px 32px;
    line-height: 1.75;
    font-size: 14px;
  }}
  h1 {{ font-size: 20px; margin: 0 0 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; }}
  h2 {{ font-size: 16px; margin: 18px 0 8px; color: #1e293b; }}
  h3 {{ font-size: 14.5px; margin: 14px 0 6px; color: #334155; }}
  p {{ margin: 6px 0; }}
  table {{ border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 13px; }}
  td, th {{ border: 1px solid #cbd5e1; padding: 6px 10px; vertical-align: top; }}
  td p {{ margin: 2px 0; }}
  pre {{
    white-space: pre-wrap;
    word-break: break-word;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13px;
    line-height: 1.65;
  }}
</style>
</head>
<body>
{body_html}
</body>
</html>"""


def infer_subject(rel_path: Path, subjects: list[str]) -> str:
    parts = rel_path.parts
    if len(parts) >= 2:
        top = parts[0].strip()
        if top:
            return top
    lower_name = rel_path.name.lower()
    for s in subjects:
        if s.lower() in lower_name:
            return s
    if any(k in lower_name for k in ("math", "数学", "口算", "算术", "奥数", "几何", "方程")):
        return "数学"
    if any(k in lower_name for k in ("english", "英语", "单词", "听力", "grammar", "reading")):
        return "英语"
    if any(k in lower_name for k in ("chinese", "语文", "作文", "古诗", "阅读", "生字", "拼音")):
        return "语文"
    return subjects[0] if subjects else "综合"


def extract_topics_and_summary(title: str, text: str) -> tuple[list[str], str]:
    topics: list[str] = []
    sample = f"{title}\n{text[:3000]}"
    for pat in _TOPIC_PATTERNS:
        for m in pat.finditer(sample):
            token = m.group(0).strip()
            if token and token not in topics:
                topics.append(token)
            if len(topics) >= 8:
                break
        if len(topics) >= 8:
            break
    lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.startswith("[第")]
    summary = " ".join(lines[:4])[:180] if lines else title
    return topics, summary


def _fast_file_fingerprint(path: Path, st_size: int) -> str:
    """Compute a fast, stable content fingerprint without reading huge files end-to-end."""
    h = hashlib.sha256()
    h.update(str(st_size).encode("ascii"))
    with path.open("rb") as fh:
        head = fh.read(65536)
        h.update(head)
        if st_size > 131072:
            fh.seek(max(0, st_size - 65536))
            h.update(fh.read(65536))
    return h.hexdigest()


def parse_single_material(db: Session, material: StudyMaterial, base_dir: Path) -> StudyMaterial:
    """Extract text/OCR for one indexed StudyMaterial and persist immediately."""
    target = (base_dir / material.rel_path).resolve()
    if not target.exists() or not target.is_file():
        material.parse_status = "error"
        material.parse_error = f"文件不存在：{material.rel_path}"
        material.updated_at = utc_now_iso()
        db.commit()
        db.refresh(material)
        return material

    try:
        text, page_count, parse_status, parse_error = extract_document_text(target)
        clean_text = _clean_utf8_text(text)
        clean_err = _clean_utf8_text(parse_error) if parse_error else None
        topics, summary = extract_topics_and_summary(_clean_utf8_text(target.stem), clean_text)
        material.extracted_text = clean_text
        material.page_count = page_count
        material.summary = _clean_utf8_text(summary)
        material.topics_json = json.dumps(
            [_clean_utf8_text(t) for t in topics], ensure_ascii=False
        )
        material.parse_status = parse_status
        material.parse_error = clean_err
        material.updated_at = utc_now_iso()
        db.commit()
        db.refresh(material)
        return material
    except Exception as exc:
        logger.warning("Failed to parse/save study material %s: %s", material.rel_path, exc)
        db.rollback()
        fresh = db.get(StudyMaterial, material.id)
        if fresh:
            fresh.parse_status = "error"
            fresh.parse_error = _clean_utf8_text(str(exc))[:300]
            fresh.updated_at = utc_now_iso()
            db.commit()
            db.refresh(fresh)
            return fresh
        return material


def scan_study_materials(
    db: Session,
    profile: StudyProfile,
    *,
    index_only: bool = False,
    parse_limit: int = 5,
) -> dict[str, Any]:
    """Fast directory indexing first (never times out), followed by optional bounded batch parse."""
    base_dir, _ = resolve_materials_dir(profile)
    subjects = parse_subjects(profile.subjects_json)
    ensure_subject_folders(base_dir, subjects)

    existing_rows = db.scalars(
        select(StudyMaterial).where(StudyMaterial.profile_id == profile.id)
    ).all()
    by_rel = {row.rel_path: row for row in existing_rows}

    seen_rel: set[str] = set()
    scanned = 0
    added = 0
    updated = 0
    errors: list[str] = []
    now = utc_now_iso()

    for path in sorted(base_dir.rglob("*")):
        if not path.is_file():
            continue
        name = path.name
        if name.startswith(".") or name.startswith("~$") or name.lower() in IGNORE_FILENAMES:
            continue
        ext = path.suffix.lower()
        if ext not in SUPPORTED_EXTS:
            continue

        rel = path.relative_to(base_dir).as_posix()
        seen_rel.add(rel)
        scanned += 1

        try:
            st = path.stat()
            file_size = st.st_size
            file_hash = _fast_file_fingerprint(path, file_size)
        except OSError as exc:
            errors.append(f"{rel}: {exc}")
            continue

        subject = infer_subject(path.relative_to(base_dir), subjects)
        existing = by_rel.get(rel)
        if existing and existing.content_hash == file_hash and existing.subject == subject:
            continue

        topics, summary = extract_topics_and_summary(path.stem, "")
        if existing:
            content_changed = existing.content_hash != file_hash
            existing.subject = subject
            existing.title = path.stem
            existing.file_ext = ext
            existing.file_size = file_size
            existing.content_hash = file_hash
            if content_changed:
                existing.extracted_text = ""
                existing.page_count = None
                existing.summary = summary
                existing.topics_json = json.dumps(topics, ensure_ascii=False)
                existing.parse_status = "pending"
                existing.parse_error = None
            existing.updated_at = now
            updated += 1
        else:
            db.add(
                StudyMaterial(
                    id=new_ulid("stm"),
                    profile_id=profile.id,
                    subject=subject,
                    title=path.stem,
                    rel_path=rel,
                    file_ext=ext,
                    file_size=file_size,
                    content_hash=file_hash,
                    extracted_text="",
                    page_count=None,
                    summary=summary,
                    topics_json=json.dumps(topics, ensure_ascii=False),
                    parse_status="pending",
                    parse_error=None,
                    created_at=now,
                    updated_at=now,
                )
            )
            added += 1

    removed = 0
    for rel, row in by_rel.items():
        if rel not in seen_rel:
            db.delete(row)
            removed += 1

    db.commit()

    parsed = 0
    if not index_only and parse_limit > 0:
        pending_rows = list(
            db.scalars(
                select(StudyMaterial)
                .where(
                    StudyMaterial.profile_id == profile.id,
                    StudyMaterial.parse_status == "pending",
                )
                .order_by(StudyMaterial.id.asc())
                .limit(parse_limit)
            ).all()
        )
        for row in pending_rows:
            parse_single_material(db, row, base_dir)
            parsed += 1

    remaining_pending = len(
        db.scalars(
            select(StudyMaterial.id).where(
                StudyMaterial.profile_id == profile.id,
                StudyMaterial.parse_status == "pending",
            )
        ).all()
    )

    return {
        "materials_dir": str(base_dir),
        "scanned": scanned,
        "added": added,
        "updated": updated,
        "removed": removed,
        "parsed": parsed,
        "pending_count": remaining_pending,
        "errors": errors,
    }


def parse_study_materials_batch(
    db: Session,
    profile: StudyProfile,
    *,
    material_ids: list[str] | None = None,
    subject: str | None = None,
    limit: int = 5,
    force: bool = False,
) -> dict[str, Any]:
    """Parse a bounded batch of pending materials or explicitly selected material IDs."""
    base_dir, _ = resolve_materials_dir(profile)

    if material_ids:
        stmt = select(StudyMaterial).where(
            StudyMaterial.profile_id == profile.id,
            StudyMaterial.id.in_(material_ids),
        )
        targets = list(db.scalars(stmt.order_by(StudyMaterial.id.asc())).all())
        if not force:
            # Parse pending/empty/error files first; if all ok, still honor explicit selection
            targets = [
                m for m in targets if m.parse_status != "ok" or len(m.extracted_text or "") == 0
            ] or targets
    else:
        stmt = select(StudyMaterial).where(StudyMaterial.profile_id == profile.id)
        if subject and subject != "all":
            stmt = stmt.where(StudyMaterial.subject == subject)
        if force:
            stmt = stmt.where(StudyMaterial.parse_status.in_(["pending", "empty_scanned", "error"]))
        else:
            stmt = stmt.where(StudyMaterial.parse_status == "pending")
        targets = list(db.scalars(stmt.order_by(StudyMaterial.id.asc()).limit(limit)).all())

    processed_items: list[StudyMaterial] = []
    succeeded = 0
    empty_scanned = 0
    failed = 0

    for row in targets:
        updated_row = parse_single_material(db, row, base_dir)
        processed_items.append(updated_row)
        if updated_row.parse_status == "ok":
            succeeded += 1
        elif updated_row.parse_status == "empty_scanned":
            empty_scanned += 1
        else:
            failed += 1

    remaining_pending = len(
        db.scalars(
            select(StudyMaterial.id).where(
                StudyMaterial.profile_id == profile.id,
                StudyMaterial.parse_status == "pending",
            )
        ).all()
    )

    return {
        "processed": len(processed_items),
        "succeeded": succeeded,
        "empty_scanned": empty_scanned,
        "failed": failed,
        "remaining_pending": remaining_pending,
        "items": processed_items,
    }


def save_uploaded_material(
    db: Session,
    profile: StudyProfile,
    subject: str,
    filename: str,
    content: bytes,
) -> StudyMaterial:
    base_dir, _ = resolve_materials_dir(profile)
    base_resolved = base_dir.resolve()
    safe_subject = subject.replace("/", "_").replace("\\", "_").strip() or "综合"
    if safe_subject in {".", ".."} or ".." in safe_subject:
        raise ValueError("非法的学科目录名")
    ensure_subject_folders(base_dir, list({*parse_subjects(profile.subjects_json), safe_subject}))

    clean_name = Path(filename).name.replace("/", "_").replace("\\", "_")
    if not clean_name or clean_name in {".", ".."}:
        raise ValueError("非法的文件名")
    ext = Path(clean_name).suffix.lower()
    if ext not in SUPPORTED_EXTS:
        raise ValueError(
            f"不支持的文件格式 {ext or '(无后缀)'}，"
            "请上传 PDF / Word (.docx/.doc) / 图片 (.jpg/.png/.webp) / TXT / MD"
        )
    target = (base_resolved / safe_subject / clean_name).resolve()
    if not target.is_relative_to(base_resolved):
        raise ValueError("非法的文件存储路径")
    target.write_bytes(content)

    rel = target.relative_to(base_resolved).as_posix()
    file_size = target.stat().st_size
    file_hash = _fast_file_fingerprint(target, file_size)
    now = utc_now_iso()

    row = db.scalar(
        select(StudyMaterial).where(
            StudyMaterial.profile_id == profile.id,
            StudyMaterial.rel_path == rel,
        )
    )
    if row:
        row.subject = safe_subject
        row.title = target.stem
        row.file_ext = ext
        row.file_size = file_size
        row.content_hash = file_hash
        row.parse_status = "pending"
        row.parse_error = None
        row.updated_at = now
    else:
        row = StudyMaterial(
            id=new_ulid("stm"),
            profile_id=profile.id,
            subject=safe_subject,
            title=target.stem,
            rel_path=rel,
            file_ext=ext,
            file_size=file_size,
            content_hash=file_hash,
            extracted_text="",
            page_count=None,
            summary=target.stem,
            topics_json="[]",
            parse_status="pending",
            parse_error=None,
            created_at=now,
            updated_at=now,
        )
        db.add(row)
    db.commit()
    db.refresh(row)

    return parse_single_material(db, row, base_dir)


# --- Targeted Quiz Generation (Grounded in Local School PDFs/Word + Optional Mistakes) ---

_FIGURE_HINT_RE = re.compile(
    r"如图|下图|如图所示|数轴|图形|几何|阴影部分|填表|表格|柱状图|折线图|统计图"
)
_PAGE_MARKER_RE = re.compile(r"\[第\s*(\d+)\s*页\]")
_INLINE_Q_SPLIT_RE = re.compile(
    r"(?:^|\n|\s+)(?=(?:\d{1,2})[\.、．]\s*(?:[（(]\d{4}|[\u4e00-\u9fa5A-Za-z|（(]))"
)
_LEADING_QNO_RE = re.compile(r"^\s*(?:\d{1,2}|[一二三四五六七八九十]+)[\.、．\)）]\s*")
_SUB_Q_BREAK_RE = re.compile(r"(?<!\n)\s+(?=[（(]\d{1,2}[）)]|[①②③④⑤⑥⑦⑧])")
_INLINE_OPT_MARKER_RE = re.compile(r"(?:^|\s|）|\))([A-D])[\.、．:：]\s*")
_GENERIC_Q_TYPES = {"", "练习题", "校内原题精选", "题目", "习题", "综合题"}
_DANGEROUS_SVG_RE = re.compile(
    r"<\s*(?:script|foreignObject|iframe|object|embed)\b.*?</\s*(?:script|foreignObject|iframe|object|embed)\s*>",
    re.IGNORECASE | re.DOTALL,
)
_SVG_EVENT_ATTR_RE = re.compile(r"\s+on[a-z]+\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+)", re.IGNORECASE)
_SVG_EXT_REF_RE = re.compile(r"(?:javascript:|https?://|file://)", re.IGNORECASE)


def sanitize_diagram_svg(raw: str | None) -> str | None:
    """Validate and sanitize an optional inline SVG diagram for safe UI & PDF rendering."""
    if not raw or not isinstance(raw, str):
        return None
    s = _clean_utf8_text(raw).strip()
    start = s.lower().find("<svg")
    end = s.lower().rfind("</svg>")
    if start < 0 or end < 0 or end <= start:
        return None
    s = s[start : end + 6]
    if len(s) > 28_000:
        return None
    s = _DANGEROUS_SVG_RE.sub("", s)
    s = _SVG_EVENT_ATTR_RE.sub("", s)
    if _SVG_EXT_REF_RE.search(s):
        return None
    if "xmlns=" not in s[:180]:
        s = s.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"', 1)
    return s


def _split_inline_options(stem: str, existing_options: list[str]) -> tuple[str, list[str]]:
    """Extract inline A./B./C./D. options from stem so every option renders on its own line."""
    cleaned_existing = [
        re.sub(r"\s+", " ", _clean_utf8_text(str(o))).strip()
        for o in existing_options
        if str(o).strip()
    ]
    if cleaned_existing:
        # Also normalize option labels like "A、" -> "A. "
        normalized_opts = [
            re.sub(r"^([A-D])[\.、．:：]\s*", r"\1. ", opt) for opt in cleaned_existing
        ]
        # Strip accidental duplicate trailing options from stem if A. & B. are both in stem
        m_a = re.search(r"(?:\s|^)A[\.、．:：]\s*", stem)
        m_b = re.search(r"(?:\s|^)B[\.、．:：]\s*", stem)
        if m_a and m_b and m_a.start() < m_b.start():
            stem = stem[: m_a.start()].strip()
        return stem, normalized_opts

    # Find inline A. ... B. ... (C. ... D. ...)
    matches = list(_INLINE_OPT_MARKER_RE.finditer(stem))
    if len(matches) < 2:
        return stem, []

    # Locate the first sequence starting with A followed by B
    seq_start = -1
    for i, m in enumerate(matches):
        if m.group(1) == "A" and i + 1 < len(matches) and matches[i + 1].group(1) == "B":
            seq_start = i
            break
    if seq_start < 0:
        return stem, []

    selected = [matches[seq_start]]
    expected_next = {"A": "B", "B": "C", "C": "D"}
    for m in matches[seq_start + 1 :]:
        prev_letter = selected[-1].group(1)
        if m.group(1) == expected_next.get(prev_letter):
            selected.append(m)
        else:
            break

    if len(selected) < 2:
        return stem, []

    # Preserve closing paren if regex consumed it before A.
    cut_pos = selected[0].start()
    if stem[cut_pos : cut_pos + 1] in {"）", ")"}:
        cut_pos += 1
    new_stem = stem[:cut_pos].strip()

    options: list[str] = []
    for idx, m in enumerate(selected):
        letter = m.group(1)
        val_start = m.end()
        if idx + 1 < len(selected):
            val_end = selected[idx + 1].start()
            if stem[val_end : val_end + 1] in {"）", ")"}:
                val_end += 1
        else:
            val_end = len(stem)
        val = re.sub(r"\s+", " ", stem[val_start:val_end]).strip()
        if val:
            options.append(f"{letter}. {val}")

    if len(options) >= 2 and len(new_stem) >= 4:
        return new_stem, options
    return stem, []


def _format_stem_lines(stem: str) -> str:
    """Keep clean multi-line formatting for sub-questions (1)/(2)/(3) while stripping OCR noise."""
    s = _PAGE_MARKER_RE.sub("", _clean_utf8_text(stem))
    s = _LEADING_QNO_RE.sub("", s).strip()
    # Normalize each existing line without collapsing intentional line breaks
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in s.splitlines()]
    s = "\n".join(ln for ln in lines if ln)
    # Break inline sub-questions like "化简：（1）... （2）..." onto separate lines
    s = _SUB_Q_BREAK_RE.sub("\n", s)
    s = re.sub(r"([:：])\s*(?=[（(]1[）)]|①)", r"\1\n", s)
    # Remove trailing stray semicolons/punctuation right before line breaks
    return s.strip()


def _classify_question_type(
    stem: str,
    options: list[str],
    current_type: str | None,
    subject: str,
) -> str:
    cur = (current_type or "").strip()
    if cur and cur not in _GENERIC_Q_TYPES:
        return cur
    if len(options) >= 2:
        return "选择题"
    if any(k in stem for k in ("判断", "对错", "正误", "是否正确")):
        return "判断题"
    if "化简" in stem:
        return "化简题"
    if any(
        k in stem
        for k in ("列竖式", "竖式计算", "脱式计算", "口算", "解方程", "计算：", "计算:")
    ):
        return "计算题"
    if any(k in stem for k in ("填表", "填空", "____", "___")):
        return "填空题"
    if re.search(r"[（(]\s{0,4}[）)]", stem) and len(stem) < 120:
        return "填空题"
    if subject == "语文":
        if any(k in stem for k in ("默写", "古诗", "背诵")):
            return "古诗默写"
        if any(k in stem for k in ("阅读", "短文", "中心思想", "段落")):
            return "阅读理解"
        if any(k in stem for k in ("作文", "写作", "片段")):
            return "写作题"
    if subject == "英语":
        if any(k in stem.lower() for k in ("translate", "翻译")):
            return "翻译题"
        if any(k in stem.lower() for k in ("read", "passage", "阅读")):
            return "阅读理解"
        if any(k in stem for k in ("句型转换", "连词成句", "改写")):
            return "句型转换"
    if any(k in stem for k in ("多少", "应用题", "求证", "证明", "说明理由", "已知", "如图")):
        return "解答题"
    return "解答题"


def normalize_quiz_question(
    item: dict[str, Any],
    *,
    index: int,
    subject: str,
    default_source_ref: str = "",
) -> dict[str, Any]:
    """Normalize quiz question type, line-formatted stem, per-line options, and safe SVG."""
    raw_stem = _clean_utf8_text(str(item.get("stem") or "")).strip()
    raw_opts = item.get("options") if isinstance(item.get("options"), list) else []
    stem_no_opts, clean_opts = _split_inline_options(raw_stem, raw_opts)
    formatted_stem = _format_stem_lines(stem_no_opts)
    q_type = _classify_question_type(
        formatted_stem,
        clean_opts,
        str(item.get("type") or ""),
        subject,
    )
    diagram_svg = sanitize_diagram_svg(item.get("diagram_svg"))
    src_mat_id = str(item.get("source_material_id") or "").strip() or None
    src_page_raw = item.get("source_page")
    src_page = int(src_page_raw) if isinstance(src_page_raw, int) and src_page_raw >= 1 else None

    return {
        "index": index,
        "type": q_type,
        "stem": formatted_stem,
        "options": clean_opts,
        "answer": _clean_utf8_text(str(item.get("answer") or "")).strip(),
        "explanation": _clean_utf8_text(str(item.get("explanation") or "")).strip(),
        "source_ref": _clean_utf8_text(str(item.get("source_ref") or default_source_ref)).strip(),
        "knowledge_point": _clean_utf8_text(
            str(item.get("knowledge_point") or f"{subject}重点")
        ).strip(),
        "diagram_svg": diagram_svg,
        "source_material_id": src_mat_id,
        "source_page": src_page,
        "user_result": item.get("user_result") or "unanswered",
        "error_reason": item.get("error_reason"),
        "student_answer": item.get("student_answer"),
    }


def _split_material_by_pages(text: str) -> list[tuple[int, str]]:
    """Split extracted material text into (1-based page_no, page_text) pairs."""
    matches = list(_PAGE_MARKER_RE.finditer(text))
    if not matches:
        return [(1, text)]
    pages: list[tuple[int, str]] = []
    for i, m in enumerate(matches):
        page_no = int(m.group(1))
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        body = text[start:end].strip()
        if body:
            pages.append((page_no, body))
    return pages or [(1, text)]


def _looks_like_clean_question(text: str, subject: str) -> bool:
    """Filter out tiny orphan sub-expressions or severely garbled OCR collisions."""
    compact = re.sub(r"\s+", "", text)
    if len(compact) < 12:
        return False
    # Reject obvious multi-column OCR duplicate-letter collisions like "D.3 D.以上"
    if len(re.findall(r"(?:^|\s)D[\.、．]", text)) >= 2:
        return False
    if subject == "英语":
        return len(re.findall(r"[A-Za-z]{2,}", text)) >= 3
    # For math/Chinese, require either >= 4 Chinese chars or a clear question prompt
    cn_chars = len(re.findall(r"[\u4e00-\u9fa5]", text))
    return cn_chars >= 4


def _extract_clean_chunks_from_page(page_text: str) -> list[str]:
    """Split a worksheet page into discrete, well-formed questions (preserving sub-questions)."""
    # Strip common worksheet header/metadata lines
    cleaned_lines: list[str] = []
    for raw_ln in page_text.splitlines():
        ln = raw_ln.strip()
        if not ln:
            continue
        if re.match(
            r"^(?:知识点\s*\d+|基础过关|能力提升|拓展探究|中档题运用|姓名|班级|学号|日期)\b",
            ln,
        ):
            continue
        cleaned_lines.append(ln)
    joined = "\n".join(cleaned_lines)
    if not joined:
        return []

    raw_parts = [p.strip() for p in _INLINE_Q_SPLIT_RE.split(joined) if p.strip()]
    if len(raw_parts) <= 1:
        raw_parts = [p.strip() for p in _QUESTION_SPLIT_RE.split(joined) if p.strip()]

    # Merge orphan sub-items like "(1) ... (2) ..." back into the preceding "计算：" / "化简：" stem
    merged: list[str] = []
    for part in raw_parts:
        if (
            merged
            and re.match(r"^[（(]\d{1,2}[）)]", part)
            and len(merged[-1]) < 260
        ):
            merged[-1] = f"{merged[-1]}\n{part}"
        else:
            merged.append(part)
    return merged


def _heuristic_extract_questions(
    materials: list[StudyMaterial],
    mistakes: list[StudyMistake],
    subject: str,
    count: int,
) -> list[dict[str, Any]]:
    """Deterministic fallback when no LLM is configured: extract cleanly formatted items."""
    items: list[dict[str, Any]] = []

    # Prioritize unmastered mistakes first if provided
    for m in mistakes:
        if len(items) >= count:
            break
        items.append(
            normalize_quiz_question(
                {
                    "type": "错题重练",
                    "stem": m.question_text.strip(),
                    "options": [],
                    "answer": m.correct_answer or "请对照原解析核对",
                    "explanation": m.analysis or f"巩固薄弱知识点：{m.knowledge_point}",
                    "source_ref": m.source_ref or "个人错题本",
                    "knowledge_point": m.knowledge_point or "综合考点",
                },
                index=len(items) + 1,
                subject=subject,
            )
        )

    fallback_candidates: list[dict[str, Any]] = []
    for mat in materials:
        if len(items) >= count:
            break
        raw = (mat.extracted_text or "").strip()
        if not raw:
            continue
        topics = json.loads(mat.topics_json or "[]")
        default_kp = topics[0] if topics else f"{subject}同步练习"
        is_visual_mat = mat.file_ext in {".pdf", *IMAGE_EXTS}

        for page_no, page_text in _split_material_by_pages(raw):
            if len(items) >= count:
                break
            chunks = _extract_clean_chunks_from_page(page_text)
            for ch in chunks:
                if len(items) >= count:
                    break
                trimmed = ch[:360].strip()
                has_figure = bool(_FIGURE_HINT_RE.search(trimmed))
                candidate = normalize_quiz_question(
                    {
                        "type": "",
                        "stem": trimmed,
                        "options": [],
                        "answer": "请参考学校原资料答案（配置默认大模型后可自动生成变式题与详解）",
                        "explanation": f"摘录自本地资料《{mat.title}》第 {page_no} 页。",
                        "source_ref": mat.rel_path,
                        "knowledge_point": default_kp,
                        "source_material_id": mat.id if (is_visual_mat and has_figure) else None,
                        "source_page": page_no if (is_visual_mat and has_figure) else None,
                    },
                    index=len(items) + 1,
                    subject=subject,
                )
                if _looks_like_clean_question(trimmed, subject):
                    items.append(candidate)
                elif len(trimmed) >= 8:
                    fallback_candidates.append(candidate)

    # If strict filter left fewer than requested, pad with best remaining candidates
    for cand in fallback_candidates:
        if len(items) >= count:
            break
        cand["index"] = len(items) + 1
        items.append(cand)

    if not items:
        items.append(
            normalize_quiz_question(
                {
                    "type": "提示",
                    "stem": (
                        f"当前「{subject}」资料库暂无可提取文本，"
                        "请先拖入 PDF/Word 试卷或配置默认大模型。"
                    ),
                    "options": [],
                    "answer": "",
                    "explanation": "",
                    "source_ref": "系统提示",
                    "knowledge_point": subject,
                },
                index=1,
                subject=subject,
            )
        )
    return items


_HEADER_NOISE_LINE_RE = re.compile(
    r"^(?:姓名|班级|学号|日期|时间|得分|总分|满分|装订线|密封线|第\s*\d+\s*页|共\s*\d+\s*页|"
    r"\[\s*第\s*\d+\s*页\s*\])"
)


def _extract_query_keywords(*texts: str | None) -> list[str]:
    """Extract compact Chinese/English keywords for relevant material paragraph matching."""
    stop = {"综合考点", "综合", "练习", "题目", "复习", "巩固", "学校", "同步", "作业", "试卷"}
    kws: list[str] = []
    seen: set[str] = set()
    for raw in texts:
        if not raw:
            continue
        for token in re.findall(r"[\u4e00-\u9fa5]{2,8}|[A-Za-z0-9]{3,16}", raw):
            low = token.lower()
            if low in stop or low in seen:
                continue
            seen.add(low)
            kws.append(token)
            if len(kws) >= 18:
                return kws
    return kws


def _select_relevant_material_excerpt(
    text: str,
    keywords: list[str],
    budget: int,
) -> str:
    """Strip header/page noise and prioritize paragraphs matching focus/mistake keywords."""
    if not text or budget <= 0:
        return ""
    cleaned_lines: list[str] = []
    for raw_ln in text.splitlines():
        ln = _PAGE_MARKER_RE.sub("", raw_ln).strip()
        if not ln:
            if cleaned_lines and cleaned_lines[-1] != "":
                cleaned_lines.append("")
            continue
        if _HEADER_NOISE_LINE_RE.match(ln) and len(ln) <= 32:
            continue
        cleaned_lines.append(ln)
    cleaned = "\n".join(cleaned_lines).strip()
    if len(cleaned) <= budget:
        return cleaned
    if not keywords:
        return cleaned[:budget]

    # Split into compact chunks (paragraphs or question blocks)
    raw_blocks = [b.strip() for b in re.split(r"\n{2,}", cleaned) if b.strip()]
    if len(raw_blocks) <= 2:
        raw_blocks = [b.strip() for b in _INLINE_Q_SPLIT_RE.split(cleaned) if b.strip()]
    if len(raw_blocks) <= 1:
        return cleaned[:budget]

    scored: list[tuple[int, int, str]] = []
    for idx, blk in enumerate(raw_blocks):
        blk_low = blk.lower()
        score = sum(1 for kw in keywords if kw.lower() in blk_low)
        scored.append((score, idx, blk))

    if max(s for s, _, _ in scored) == 0:
        return cleaned[:budget]

    # Pick highest-scoring blocks first, preserving original reading order
    selected_indices: set[int] = set()
    used = 0
    for score, idx, blk in sorted(scored, key=lambda x: (-x[0], x[1])):
        if score <= 0:
            break
        piece_len = min(len(blk), 600) + 2
        if used + piece_len > budget and selected_indices:
            continue
        selected_indices.add(idx)
        used += piece_len
        if used >= budget * 0.85:
            break

    # Fill any remaining budget from leading blocks for grade/style context
    for _score, idx, blk in scored:
        if idx in selected_indices:
            continue
        piece_len = min(len(blk), 500) + 2
        if used + piece_len > budget:
            break
        selected_indices.add(idx)
        used += piece_len

    ordered = [raw_blocks[i][:600] for i in sorted(selected_indices)]
    return "\n\n".join(ordered)[:budget]


async def generate_targeted_quiz(
    db: Session,
    *,
    profile: StudyProfile,
    subject: str,
    material_ids: list[str],
    question_count: int = 5,
    difficulty: str = "standard",
    include_mistakes: bool = True,
    focus_note: str | None = None,
) -> tuple[StudyQuiz, bool]:
    """Generate a practice quiz strictly grounded in local school materials + optional mistakes."""
    if material_ids:
        materials = list(
            db.scalars(
                select(StudyMaterial)
                .where(
                    StudyMaterial.profile_id == profile.id,
                    StudyMaterial.id.in_(material_ids),
                )
                .order_by(StudyMaterial.updated_at.desc())
            ).all()
        )
    else:
        materials = list(
            db.scalars(
                select(StudyMaterial)
                .where(
                    StudyMaterial.profile_id == profile.id,
                    StudyMaterial.subject == subject,
                    StudyMaterial.parse_status == "ok",
                )
                .order_by(StudyMaterial.updated_at.desc())
                .limit(5)
            ).all()
        )

    mistakes: list[StudyMistake] = []
    if include_mistakes:
        mistakes = list(
            db.scalars(
                select(StudyMistake)
                .where(
                    StudyMistake.profile_id == profile.id,
                    StudyMistake.subject == subject,
                    StudyMistake.mastery_status != "mastered",
                )
                .order_by(StudyMistake.next_review_at.asc(), StudyMistake.created_at.desc())
                .limit(10)
            ).all()
        )

    # Build grounded prompt context from local PDF/Word files (keyword-focused excerpting)
    focus_keywords = _extract_query_keywords(
        focus_note,
        *(mk.knowledge_point for mk in mistakes),
    )
    material_blocks: list[str] = []
    per_mat_budget = max(1200, int(9000 / max(1, len(materials))))
    for m in materials:
        snippet = _select_relevant_material_excerpt(
            (m.extracted_text or "").strip(),
            focus_keywords,
            per_mat_budget,
        )
        if snippet:
            material_blocks.append(
                f"=== 本地资料：《{m.title}》（路径：{m.rel_path}）===\n{snippet}"
            )

    mistake_blocks: list[str] = []
    for idx, mk in enumerate(mistakes, start=1):
        mistake_blocks.append(
            f"{idx}. [知识点:{mk.knowledge_point} | 错因:{mk.error_reason}] "
            f"原错题：{mk.question_text[:220]}"
            + (f" | 孩子当时答：{mk.student_answer[:80]}" if mk.student_answer else "")
        )

    diff_label = {
        "basic": "基础巩固（紧扣课本基础与例题，树立信心）",
        "standard": "同步标准（与学校老师发的练习卷难度一致）",
        "challenge": "思维拔高（在当前年级考纲内适当增加综合应用，但严禁超纲）",
    }.get(difficulty, "同步标准")

    system_prompt = (
        "你是一位经验丰富的中国小学/初中教研老师，"
        "擅长严格依据学生所在年级与学校发来的真实试卷/讲义出同步练习题。\n"
        "核心铁律：\n"
        "1. 严格遵守学生所在年级的教学大纲，绝对不能超纲"
        "（例如小学阶段不得用初中二元一次方程或负指数等超纲解法）。\n"
        "2. 若提供了本地学校资料，必须高度贴合资料中的题型风格、"
        "词汇/计算范围与单元考点，通过换数据、换情境做高质量变式题，不得脱离学校进度。\n"
        "3. 若提供了学生近期错题与薄弱知识点，"
        "请按约 70% 针对性攻克薄弱考点 + 30% 校内同步重点的比例组卷。\n"
        "4. 只输出严格 JSON 对象，不要输出任何额外说明文字。"
    )

    user_prompt_parts = [
        f"学生年级：{profile.grade}（学科：{subject}）",
        f"出题数量：{question_count} 道",
        f"难度定位：{diff_label}",
    ]
    if focus_note and focus_note.strip():
        user_prompt_parts.append(f"家长补充要求：{focus_note.strip()}")
    if material_blocks:
        user_prompt_parts.append(
            "【学校/老师发来的本地题库参考资料】\n" + "\n\n".join(material_blocks)
        )
    else:
        user_prompt_parts.append(
            "【说明】该学科本地资料库目前为空，请严格按中国大陆现行教材对应年级同步考点出题。"
        )
    if mistake_blocks:
        user_prompt_parts.append(
            "【学生近期未掌握错题与薄弱点（请重点针对性出变式题巩固）】\n"
            + "\n".join(mistake_blocks)
        )

    user_prompt_parts.append(
        "请返回严格 JSON：\n"
        "{\n"
        '  "title": "简短试卷标题（如：数学·小数乘法薄弱点巩固卷）",\n'
        '  "questions": [\n'
        "    {\n"
        '      "type": "明确题型（选择题/填空题/计算题/化简题/判断题/应用题/阅读理解/解答题）",\n'
        '      "stem": "清晰完整的题干（不含选项；有(1)(2)小题用 \\n 换行，不拼多题）",\n'
        '      "options": ["A. 选项一", "B. 选项二", "C. 选项三", "D. 选项四"],\n'
        '      "answer": "标准答案",\n'
        '      "explanation": "适合该年级孩子听懂的分步解析 + 易错提醒",\n'
        '      "source_ref": "对应的参考本地文件名（或 错题本薄弱点）",\n'
        '      "knowledge_point": "对应核心知识点（简短，4-12字）",\n'
        '      "diagram_svg": "可选：若涉及数轴/简单几何/坐标系/表格，输出简洁内联 SVG '
        '(带 viewBox=\\"0 0 380 110\\"、白底深色线条标注、禁外链与 script)；无需填 null"\n'
        "    }\n"
        "  ]\n"
        "}\n"
        "排版硬性要求：\n"
        "1. 选择题必须把 A/B/C/D 选项放入 options 数组（每项一个），题干中不要重复选项。\n"
        "2. 非选择题的 options 返回空数组 []。\n"
        "3. 若题干提到“如图”“数轴上”，必须提供 diagram_svg，否则改写为完整文字题干。"
    )

    generated_by_llm = False
    quiz_title = f"{subject} · {profile.grade} 针对性练习卷"
    questions: list[dict[str, Any]] = []

    try:
        res = await complete_default_llm_json(
            system_prompt=system_prompt,
            user_prompt="\n\n".join(user_prompt_parts),
            temperature=0.35,
            max_tokens=4800,
            timeout=110.0,
            feature="study_quiz",
            source_title=f"{subject}出题({question_count}题) · {profile.grade}",
        )
        if res is not None:
            parsed, _cfg = res
            raw_qs = parsed.get("questions")
            if isinstance(raw_qs, list) and raw_qs:
                generated_by_llm = True
                if parsed.get("title"):
                    quiz_title = str(parsed["title"]).strip()[:120]
                for idx, item in enumerate(raw_qs[:question_count], start=1):
                    if not isinstance(item, dict) or not item.get("stem"):
                        continue
                    questions.append(
                        normalize_quiz_question(
                            item,
                            index=idx,
                            subject=subject,
                            default_source_ref=materials[0].title if materials else "校内同步",
                        )
                    )
    except Exception as exc:
        logger.warning("LLM study quiz generation failed, using local extraction fallback: %s", exc)

    if not questions:
        questions = _heuristic_extract_questions(materials, mistakes, subject, question_count)
        if materials:
            quiz_title = f"{subject} · 精选自《{materials[0].title}》"

    now = utc_now_iso()
    quiz = StudyQuiz(
        id=new_ulid("stq"),
        profile_id=profile.id,
        subject=subject,
        title=quiz_title,
        difficulty=difficulty,
        used_mistakes=1 if (include_mistakes and mistakes) else 0,
        source_material_ids_json=json.dumps([m.id for m in materials], ensure_ascii=False),
        source_titles_json=json.dumps([m.title for m in materials], ensure_ascii=False),
        questions_json=json.dumps(questions, ensure_ascii=False),
        total_count=len(questions),
        correct_count=0,
        wrong_count=0,
        status="draft",
        created_at=now,
        updated_at=now,
    )
    db.add(quiz)
    db.commit()
    db.refresh(quiz)
    return quiz, generated_by_llm


# --- Grading & Spaced-Review Mistake Loop ---


def _next_review_iso(days: int) -> str:
    return (datetime.now(UTC) + timedelta(days=days)).replace(microsecond=0).isoformat()


def create_study_reminder(
    db: Session,
    *,
    title: str,
    remind_at: str,
    mistake_id: str,
) -> Reminder:
    now = utc_now_iso()
    rem = Reminder(
        id=new_ulid("rem"),
        title=title,
        body="来自 Hyperman K12 学习辅导的间隔复盘提醒",
        trigger_type="once",
        trigger_at=remind_at,
        severity="normal",
        status="active",
        linked_domain="study",
        linked_entity_id=mistake_id,
        created_at=now,
        updated_at=now,
    )
    db.add(rem)
    return rem


def grade_study_quiz(
    db: Session,
    *,
    quiz: StudyQuiz,
    results: list[dict[str, Any]],
    auto_record_mistakes: bool = True,
    create_review_reminder: bool = False,
) -> tuple[StudyQuiz, int]:
    questions = json.loads(quiz.questions_json or "[]")
    res_map = {int(r["index"]): r for r in results}
    now = utc_now_iso()
    recorded_mistakes = 0

    for q in questions:
        idx = int(q.get("index") or 0)
        if idx not in res_map:
            continue
        r = res_map[idx]
        q["user_result"] = r["user_result"]
        if r.get("error_reason"):
            q["error_reason"] = r["error_reason"]
        if r.get("student_answer") is not None:
            q["student_answer"] = r["student_answer"]

        if auto_record_mistakes and r["user_result"] == "wrong":
            stem = str(q.get("stem") or "").strip()
            existing = db.scalar(
                select(StudyMistake).where(
                    StudyMistake.profile_id == quiz.profile_id,
                    StudyMistake.subject == quiz.subject,
                    StudyMistake.question_text == stem,
                    StudyMistake.mastery_status != "mastered",
                )
            )
            if not existing and stem:
                next_rev = _next_review_iso(1)
                mk = StudyMistake(
                    id=new_ulid("stk"),
                    profile_id=quiz.profile_id,
                    subject=quiz.subject,
                    knowledge_point=str(q.get("knowledge_point") or "综合考点")[:120],
                    error_reason=str(r.get("error_reason") or "concept"),
                    question_text=stem,
                    student_answer=r.get("student_answer"),
                    correct_answer=str(q.get("answer") or "") or None,
                    analysis=str(q.get("explanation") or "") or None,
                    source_ref=str(q.get("source_ref") or quiz.title)[:250],
                    mastery_status="unmastered",
                    review_count=0,
                    next_review_at=next_rev,
                    created_at=now,
                    updated_at=now,
                )
                db.add(mk)
                if create_review_reminder:
                    rem = create_study_reminder(
                        db,
                        title=f"复盘{quiz.subject}错题：{mk.knowledge_point}",
                        remind_at=next_rev,
                        mistake_id=mk.id,
                    )
                    mk.reminder_id = rem.id
                recorded_mistakes += 1
            elif existing and r.get("student_answer") and not existing.student_answer:
                existing.student_answer = str(r.get("student_answer"))
                existing.updated_at = now

    quiz.questions_json = json.dumps(questions, ensure_ascii=False)
    quiz.correct_count = sum(1 for q in questions if q.get("user_result") == "correct")
    quiz.wrong_count = sum(1 for q in questions if q.get("user_result") == "wrong")
    if quiz.correct_count + quiz.wrong_count > 0:
        quiz.status = "completed"
    quiz.updated_at = now
    db.commit()
    db.refresh(quiz)
    return quiz, recorded_mistakes


def _normalize_objective_answer(raw: str) -> str:
    s = (raw or "").strip()
    repl = {
        "＝": "=",
        "＋": "+",
        "－": "-",
        "−": "-",
        "—": "-",
        "×": "*",
        "÷": "/",
        "（": "(",
        "）": ")",
        "，": ",",
        "。": "",
        "；": ";",
        "：": ":",
        "　": "",
    }
    for k, v in repl.items():
        s = s.replace(k, v)
    return re.sub(r"\s+", "", s).lower()


def _extract_choice_letter(raw: str) -> str | None:
    s = (raw or "").strip().upper()
    m = re.match(r"^(?:选|答案[:：]?)?\s*([A-F])(?:[\.、\)）\s]|$)", s)
    return m.group(1) if m else None


def _normalize_bool_answer(raw: str) -> bool | None:
    s = _normalize_objective_answer(raw)
    if s in {"对", "正确", "√", "✓", "t", "true", "yes", "是", "对的"}:
        return True
    if s in {"错", "错误", "×", "✗", "x", "f", "false", "no", "否", "错的"}:
        return False
    return None


async def auto_grade_study_quiz(
    db: Session,
    *,
    quiz: StudyQuiz,
    answers: list[dict[str, Any]],
) -> dict[str, Any]:
    """Auto-check student answers across all question types (objective rules + AI subjective)."""
    questions = json.loads(quiz.questions_json or "[]")
    ans_map = {int(a["index"]): str(a.get("student_answer") or "").strip() for a in answers}
    results_by_idx: dict[int, dict[str, Any]] = {}
    need_llm: list[dict[str, Any]] = []

    for q in questions:
        idx = int(q.get("index") or 0)
        stu = ans_map.get(idx, "")
        ref = str(q.get("answer") or "").strip()
        qtype = str(q.get("type") or "")
        options = q.get("options") or []

        if not stu:
            results_by_idx[idx] = {
                "index": idx,
                "user_result": "unanswered",
                "error_reason": None,
                "feedback": None,
            }
            continue

        if not ref:
            need_llm.append(
                {
                    "index": idx,
                    "type": qtype,
                    "stem": str(q.get("stem") or "")[:400],
                    "reference_answer": ref,
                    "student_answer": stu[:400],
                }
            )
            continue

        # 1. Choice questions
        if options:
            stu_letter = _extract_choice_letter(stu)
            ref_letter = _extract_choice_letter(ref)
            if stu_letter and ref_letter:
                ok = stu_letter == ref_letter
                results_by_idx[idx] = {
                    "index": idx,
                    "user_result": "correct" if ok else "wrong",
                    "error_reason": None if ok else "concept",
                    "feedback": (
                        "选项核对正确" if ok else f"所选 {stu_letter}，参考答案 {ref_letter}"
                    ),
                }
                continue

        # 2. True/False questions
        if "判断" in qtype:
            sb = _normalize_bool_answer(stu)
            rb = _normalize_bool_answer(ref)
            if sb is not None and rb is not None:
                ok = sb == rb
                results_by_idx[idx] = {
                    "index": idx,
                    "user_result": "correct" if ok else "wrong",
                    "error_reason": None if ok else "concept",
                    "feedback": "判断正确" if ok else f"参考答案：{ref}",
                }
                continue

        # 3. Direct normalized match (fill-in / calculation / short answers)
        norm_stu = _normalize_objective_answer(stu)
        norm_ref = _normalize_objective_answer(ref)
        if norm_stu and norm_ref and norm_stu == norm_ref:
            results_by_idx[idx] = {
                "index": idx,
                "user_result": "correct",
                "error_reason": None,
                "feedback": "与参考答案一致",
            }
            continue

        # Send remaining non-exact fill-in / calculation / word / open questions to LLM
        need_llm.append(
            {
                "index": idx,
                "type": qtype,
                "stem": str(q.get("stem") or "")[:400],
                "reference_answer": ref[:300],
                "student_answer": stu[:400],
            }
        )

    graded_by_llm = False
    model_used: str | None = None
    if need_llm:
        try:
            res = await complete_default_llm_json(
                system_prompt=(
                    "你是严谨且温和的中国 K12 批改老师，请根据参考答案与学生作答逐题判分。\n"
                    "判定原则：数学等价写法（如 0.5 与 1/2、x=4 与 4、带或不带合理单位）算正确；"
                    "语文/英语简答题意思表达准确完整也算正确。\n"
                    '严格返回 JSON：{"items": [{"index": int, '
                    '"user_result": "correct"|"wrong", '
                    '"error_reason": "concept"|"careless"|"calculation"|"reading"|"method"|null, '
                    '"feedback": "一句话简短批注（25字内）"}]}。'
                ),
                user_prompt=(
                    f"学科：{quiz.subject}\n"
                    f"待批改题目：{json.dumps(need_llm, ensure_ascii=False)}"
                ),
                temperature=0.1,
                max_tokens=1200,
                timeout=45.0,
                feature="study_tutor",
                source_title=f"{quiz.subject}智能批改 · {quiz.title[:40]}",
            )
            if res is not None:
                parsed, used_cfg = res
                raw_items = parsed.get("items") or []
                if isinstance(raw_items, list):
                    graded_by_llm = True
                    model_used = " / ".join(
                        p for p in (used_cfg.get("provider_name"), used_cfg.get("model")) if p
                    ) or None
                    for item in raw_items:
                        if not isinstance(item, dict) or item.get("index") is None:
                            continue
                        idx = int(item["index"])
                        ures = str(item.get("user_result") or "wrong")
                        if ures not in {"correct", "wrong"}:
                            ures = "wrong"
                        ereason = item.get("error_reason")
                        if ures == "correct" or ereason not in {
                            "concept",
                            "careless",
                            "calculation",
                            "reading",
                            "method",
                        }:
                            ereason = None if ures == "correct" else "concept"
                        results_by_idx[idx] = {
                            "index": idx,
                            "user_result": ures,
                            "error_reason": ereason,
                            "feedback": str(item.get("feedback") or "").strip()[:120] or None,
                        }
        except Exception as exc:
            logger.warning("LLM auto-grade failed, falling back to local check: %s", exc)

        # Deterministic fallback for any item still ungraded
        for item in need_llm:
            idx = int(item["index"])
            if idx in results_by_idx:
                continue
            ref = item["reference_answer"]
            stu = item["student_answer"]
            norm_stu = _normalize_objective_answer(stu)
            norm_ref = _normalize_objective_answer(ref)
            # Check substring match when student wrote steps ending with final answer
            if norm_ref and len(norm_ref) >= 1 and norm_stu.endswith(norm_ref):
                results_by_idx[idx] = {
                    "index": idx,
                    "user_result": "correct",
                    "error_reason": None,
                    "feedback": "结果匹配参考答案（建议家长复核步骤）",
                }
            else:
                results_by_idx[idx] = {
                    "index": idx,
                    "user_result": "wrong",
                    "error_reason": "calculation"
                    if any(k in item["type"] for k in ("计算", "口算", "化简"))
                    else "concept",
                    "feedback": "与参考答案不完全一致，请对照解析复核",
                }

    ordered = [
        results_by_idx[int(q.get("index") or 0)]
        for q in questions
        if int(q.get("index") or 0) in results_by_idx
    ]
    return {
        "items": ordered,
        "graded_by_llm": graded_by_llm,
        "model_used": model_used,
    }


def review_study_mistake(
    db: Session,
    *,
    mistake: StudyMistake,
    passed: bool,
    create_reminder: bool = False,
) -> StudyMistake:
    now = utc_now_iso()
    if passed:
        mistake.review_count = int(mistake.review_count or 0) + 1
        if mistake.review_count >= 3:
            mistake.mastery_status = "mastered"
            mistake.next_review_at = None
        else:
            mistake.mastery_status = "reviewing"
            days = 3 if mistake.review_count == 1 else 7
            mistake.next_review_at = _next_review_iso(days)
    else:
        mistake.mastery_status = "reviewing"
        mistake.next_review_at = _next_review_iso(1)

    if create_reminder and mistake.next_review_at:
        rem = create_study_reminder(
            db,
            title=f"复盘{mistake.subject}错题：{mistake.knowledge_point}",
            remind_at=mistake.next_review_at,
            mistake_id=mistake.id,
        )
        mistake.reminder_id = rem.id

    mistake.updated_at = now
    db.commit()
    db.refresh(mistake)
    return mistake


# --- Dual-Mode AI Tutor (Guide vs Parent) ---


async def ask_study_tutor(
    db: Session,
    *,
    profile: StudyProfile,
    subject: str,
    mode: str,
    question: str,
    student_attempt: str | None = None,
    material_ids: list[str] | None = None,
) -> dict[str, Any]:
    materials: list[StudyMaterial] = []
    if material_ids:
        materials = list(
            db.scalars(
                select(StudyMaterial).where(
                    StudyMaterial.profile_id == profile.id,
                    StudyMaterial.id.in_(material_ids),
                )
            ).all()
        )
    else:
        materials = list(
            db.scalars(
                select(StudyMaterial)
                .where(
                    StudyMaterial.profile_id == profile.id,
                    StudyMaterial.subject == subject,
                    StudyMaterial.parse_status == "ok",
                )
                .order_by(StudyMaterial.updated_at.desc())
                .limit(2)
            ).all()
        )

    tutor_keywords = _extract_query_keywords(question, student_attempt)
    ref_context = "\n\n".join(
        f"《{m.title}》片段："
        + _select_relevant_material_excerpt((m.extracted_text or "").strip(), tutor_keywords, 1200)
        for m in materials
        if m.extracted_text
    )

    if mode == "guide":
        role_instruction = (
            "当前为【孩子引导模式（苏格拉底启发式）】：\n"
            "- 严禁直接把最终数字或选项答案甩给孩子！\n"
            "- 用温和鼓励的语气，把题目拆成 2-3 步浅显提示，引导孩子自己想通。\n"
            "- 最后提出 1 个最关键的小问题，让孩子试着回答第一步。\n"
            "- answer_summary 字段只写鼓励性的方向提示，不要泄露最终答案。"
        )
    else:
        role_instruction = (
            "当前为【家长速看解析模式】：\n"
            "- 直接在 answer_summary 给出清晰的标准答案和一句话核心思路，让家长 20 秒看懂。\n"
            "- guidance_steps 给出分步解题过程（严格符合该年级课内方法，绝不超纲）。\n"
            "- parent_teaching_tip 给出「怎么用孩子听得懂的语言讲清楚 + 常见踩坑点」。"
        )

    system_prompt = (
        f"你是一位耐心的 K12 {subject} 辅导老师，辅导对象为【{profile.grade}】学生。\n"
        f"{role_instruction}\n"
        "请只返回严格 JSON："
        '{"answer_summary": string, "guidance_steps": string[], '
        '"guiding_question": string|null, "parent_teaching_tip": string|null, '
        '"knowledge_point": string, "suggested_error_reason": '
        '"concept"|"careless"|"calculation"|"reading"|"method"}。'
    )

    prompt_parts = [f"学科：{subject} | 年级：{profile.grade}", f"题目：\n{question.strip()}"]
    if student_attempt and student_attempt.strip():
        prompt_parts.append(f"孩子目前的想法/作答：\n{student_attempt.strip()}")
    if ref_context:
        prompt_parts.append(f"参考学校近期讲义（用于对齐课内方法，不超纲）：\n{ref_context}")

    tutor_route = get_llm_feature_routing(db).get("study_tutor") or {"enabled": True}
    tutor_enabled = bool(tutor_route.get("enabled", True))
    active_cfg = resolve_default_llm_config()
    llm_error: str | None = None
    try:
        res = await complete_default_llm_json(
            system_prompt=system_prompt,
            user_prompt="\n\n".join(prompt_parts),
            temperature=0.3,
            max_tokens=2400,
            timeout=90.0,
            feature="study_tutor",
            source_title=f"{subject}讲题({mode}) · {question.strip().splitlines()[0][:50]}",
        )
        if res is not None:
            parsed, used_cfg = res
            steps = parsed.get("guidance_steps")
            reason = str(parsed.get("suggested_error_reason") or "concept")
            if reason not in {"concept", "careless", "calculation", "reading", "method"}:
                reason = "concept"
            model_used = " / ".join(
                p for p in (used_cfg.get("provider_name"), used_cfg.get("model")) if p
            ) or None
            failover_from = used_cfg.get("failover_from")
            failover_note = (
                f"主模型 {failover_from} 超时或异常，已自动切换至 {model_used or '备用模型'}"
                if failover_from
                else None
            )
            return {
                "mode": mode,
                "subject": subject,
                "grade": profile.grade,
                "answer_summary": str(parsed.get("answer_summary") or ""),
                "guidance_steps": (
                    [str(s).strip() for s in steps if str(s).strip()]
                    if isinstance(steps, list)
                    else []
                ),
                "guiding_question": (
                    str(parsed["guiding_question"]).strip()
                    if parsed.get("guiding_question")
                    else None
                ),
                "parent_teaching_tip": (
                    str(parsed["parent_teaching_tip"]).strip()
                    if parsed.get("parent_teaching_tip")
                    else None
                ),
                "knowledge_point": str(parsed.get("knowledge_point") or f"{subject}综合"),
                "suggested_error_reason": reason,
                "referenced_materials": [m.title for m in materials],
                "generated_by_llm": True,
                "model_used": model_used,
                "failover_note": failover_note,
            }
    except Exception as exc:
        llm_error = str(exc).strip() or type(exc).__name__
        logger.warning("LLM study tutor failed, using fallback hint: %s", llm_error)

    # Deterministic fallback with accurate diagnostic message
    if not tutor_enabled:
        fallback_summary = (
            "「K12 双模式 AI 讲题」AI 赋能当前已关闭，已先提供通用审题三步法。"
            "如需开启，请前往「大模型配置 → AI 自动赋能模块」重新启用。"
        )
    elif active_cfg is not None:
        prov_name = str(active_cfg.get("provider_name") or "")
        model_name = str(active_cfg.get("model") or "")
        model_label = " / ".join(p for p in (prov_name, model_name) if p)
        err_detail = llm_error or "返回内容为空或未能解析为标准 JSON"
        fallback_summary = (
            f"当前默认大模型（{model_label}）本次调用失败：{err_detail}。"
            "已先展示通用审题三步法，可直接重试；若该模型属于慢速深度思考模型，"
            "建议在「大模型配置」切换响应更快的对话模型作为默认模型。"
        )
    else:
        fallback_summary = (
            "尚未配置全局默认大模型，已提供通用审题三步法。"
            "前往「大模型配置」启用任意模型后即可获得针对性分步讲解。"
        )

    return {
        "mode": mode,
        "subject": subject,
        "grade": profile.grade,
        "answer_summary": fallback_summary,
        "guidance_steps": [
            "第一步：圈出题目里的已知条件和最后要求的问题（注意单位/关键词）。",
            "第二步：回想课堂上类似例题的方法，先画草图或列关系式。",
            "第三步：算出结果后代回原题检验是否符合题意。",
        ],
        "guiding_question": "你能先找出这道题里最关键的两个已知条件吗？",
        "parent_teaching_tip": (
            "建议先让孩子把题目大声读一遍并复述题意，往往读完就能自己发现突破口。"
        ),
        "knowledge_point": f"{subject}审题与分析",
        "suggested_error_reason": "reading",
        "referenced_materials": [m.title for m in materials],
        "generated_by_llm": False,
    }


def render_quiz_markdown(quiz: StudyQuiz, include_answers: bool = True) -> str:
    questions = json.loads(quiz.questions_json or "[]")
    sources = json.loads(quiz.source_titles_json or "[]")
    lines = [
        f"# {quiz.title}",
        "",
        f"- 学科：{quiz.subject} | 题数：{quiz.total_count} 题 | 难度：{quiz.difficulty}",
    ]
    if sources:
        lines.append(f"- 参考校内资料：{'、'.join(sources)}")
    lines.append("")
    lines.append("## 练习题目")
    lines.append("")
    for q in questions:
        q_idx = q.get("index")
        q_type = q.get("type", "练习题")
        q_kp = q.get("knowledge_point", "")
        lines.append(f"### {q_idx}. [{q_type}] （考点：{q_kp}）")
        lines.append(str(q.get("stem") or ""))
        for opt in q.get("options") or []:
            lines.append(f"- {opt}")
        if not include_answers:
            lines.append("\n作答区：\n\n")
        lines.append("")

    if include_answers:
        lines.append("---")
        lines.append("## 参考答案与解析（家长用）")
        lines.append("")
        for q in questions:
            lines.append(f"### 第 {q.get('index')} 题（来源：{q.get('source_ref', '')}）")
            lines.append(f"- **答案**：{q.get('answer', '')}")
            if q.get("explanation"):
                lines.append(f"- **解析**：{q.get('explanation')}")
            lines.append("")
    return "\n".join(lines)


def _build_minimal_ascii_pdf(lines: list[str]) -> bytes:
    """Zero-dependency fallback A4 PDF when macOS CoreText helper is unavailable (e.g., Linux)."""
    safe_lines = [ln.encode("latin-1", errors="replace").decode("latin-1") for ln in lines[:45]]
    text_ops = ["BT", "/F1 11 Tf", "48 790 Td", "15 TL"]
    for idx, ln in enumerate(safe_lines):
        escaped = ln.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        if idx == 0:
            text_ops.append(f"({escaped}) Tj")
        else:
            text_ops.append(f"T* ({escaped}) Tj")
    text_ops.append("ET")
    stream = "\n".join(text_ops).encode("latin-1")

    objs = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
        (
            b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
            b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n"
        ),
        b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        (
            f"5 0 obj << /Length {len(stream)} >>\nstream\n".encode("ascii")
            + stream
            + b"\nendstream\nendobj\n"
        ),
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        (
            f"trailer << /Size {len(offsets)} /Root 1 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(out)


def _render_pdf_pages_with_pypdfium2(
    path: Path,
    *,
    max_pages: int = 8,
    single_page: int | None = None,
) -> list[tuple[bytes, str]]:
    """Cross-platform PDF-to-JPEG renderer using pypdfium2 + Pillow (Windows / Linux)."""
    try:
        import io

        import pypdfium2 as pdfium  # type: ignore[import-not-found]
    except ImportError:
        return []

    results: list[tuple[bytes, str]] = []
    try:
        pdf = pdfium.PdfDocument(str(path))
        total = len(pdf)
        if single_page is not None:
            indices = [max(0, min(total - 1, single_page - 1))] if total > 0 else []
        else:
            indices = list(range(min(total, max_pages)))
        for idx in indices:
            page = pdf[idx]
            bitmap = page.render(scale=2.0)
            pil_img = bitmap.to_pil()
            buf = io.BytesIO()
            pil_img.convert("RGB").save(buf, format="JPEG", quality=85)
            results.append((buf.getvalue(), "image/jpeg"))
            page.close()
        pdf.close()
    except Exception as exc:
        logger.debug("pypdfium2 render failed for %s: %s", path.name, exc)
    return results


def _find_cjk_ttf_font() -> tuple[str, int] | None:
    """Locate a system CJK TrueType/TTC font across Windows, macOS, and Linux."""
    win_fonts = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
    candidates: list[tuple[Path, int]] = [
        (win_fonts / "msyh.ttc", 0),
        (win_fonts / "simsun.ttc", 0),
        (win_fonts / "simhei.ttf", 0),
        (Path("/System/Library/Fonts/PingFang.ttc"), 0),
        (Path("/System/Library/Fonts/STHeiti Light.ttc"), 0),
        (Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"), 0),
        (Path("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"), 0),
    ]
    for font_path, subfont_idx in candidates:
        if font_path.is_file():
            return str(font_path), subfont_idx
    return None


def _render_quiz_pdf_with_reportlab(
    *,
    title: str,
    subtitle: str,
    questions_payload: list[dict[str, Any]],
    include_answers: bool,
) -> bytes | None:
    """Render a print-ready Chinese A4 PDF via ReportLab (Windows / Linux fallback)."""
    try:
        import io

        from reportlab.lib.pagesizes import A4  # type: ignore[import-not-found]
        from reportlab.lib.units import mm  # type: ignore[import-not-found]
        from reportlab.pdfbase import pdfmetrics  # type: ignore[import-not-found]
        from reportlab.pdfbase.ttfonts import TTFont  # type: ignore[import-not-found]
        from reportlab.pdfgen import canvas  # type: ignore[import-not-found]
    except ImportError:
        return None

    try:
        font_name = "Helvetica"
        font_info = _find_cjk_ttf_font()
        if font_info:
            font_path, sub_idx = font_info
            reg_name = "HypermanCJK"
            if reg_name not in pdfmetrics.getRegisteredFontNames():
                if font_path.lower().endswith(".ttc"):
                    pdfmetrics.registerFont(TTFont(reg_name, font_path, subfontIndex=sub_idx))
                else:
                    pdfmetrics.registerFont(TTFont(reg_name, font_path))
            font_name = reg_name

        buf = io.BytesIO()
        page_w, page_h = A4
        margin_x = 18 * mm
        margin_top = 18 * mm
        margin_bottom = 18 * mm
        max_w = page_w - 2 * margin_x

        c = canvas.Canvas(buf, pagesize=A4)
        y = page_h - margin_top

        def _ensure_space(need: float) -> None:
            nonlocal y
            if y - need < margin_bottom:
                c.showPage()
                y = page_h - margin_top

        def _wrap_text(text: str, size: float, indent: float = 0.0) -> list[str]:
            avail = max(40.0, max_w - indent)
            out_lines: list[str] = []
            for raw_para in (text or "").splitlines():
                line = ""
                for ch in raw_para:
                    cand = line + ch
                    if pdfmetrics.stringWidth(cand, font_name, size) <= avail:
                        line = cand
                    else:
                        if line:
                            out_lines.append(line)
                        line = ch
                if line or not raw_para:
                    out_lines.append(line)
            return out_lines

        def _draw_wrapped(
            text: str,
            size: float,
            *,
            indent: float = 0.0,
            leading: float | None = None,
            gray: float = 0.1,
        ) -> None:
            nonlocal y
            step = leading or (size * 1.48)
            c.setFont(font_name, size)
            c.setFillGray(gray)
            for ln in _wrap_text(text, size, indent=indent):
                _ensure_space(step)
                c.drawString(margin_x + indent, y, ln)
                y -= step

        # Title & Subtitle
        c.setFont(font_name, 16)
        c.setFillGray(0.05)
        c.drawCentredString(page_w / 2, y, title[:60])
        y -= 22
        for sub_ln in subtitle.splitlines():
            _draw_wrapped(sub_ln, 9.5, gray=0.38)
        y -= 4
        c.setStrokeGray(0.75)
        c.line(margin_x, y, page_w - margin_x, y)
        y -= 14

        for q in questions_payload:
            idx = q.get("index", 1)
            qtype = str(q.get("type") or "解答题")
            kp = str(q.get("knowledge_point") or "").strip()
            header = f"第 {idx} 题  【{qtype}】" + (f"  （考点：{kp}）" if kp else "")
            _draw_wrapped(header, 11.5, gray=0.05)

            stem = str(q.get("stem") or "").strip()
            if stem:
                _draw_wrapped(stem, 10.5, indent=8.0, gray=0.12)

            for opt in q.get("options") or []:
                _draw_wrapped(str(opt), 10.0, indent=16.0, gray=0.15)

            img_path = q.get("image_path")
            if img_path and Path(str(img_path)).is_file():
                _ensure_space(130)
                try:
                    c.drawImage(
                        str(img_path),
                        margin_x + 12,
                        y - 120,
                        width=min(max_w - 24, 240),
                        height=115,
                        preserveAspectRatio=True,
                        anchor="nw",
                    )
                    y -= 126
                except Exception:
                    pass

            if include_answers:
                ans = str(q.get("answer") or "—")
                exp = str(q.get("explanation") or "").strip()
                _draw_wrapped(f"参考答案：{ans}", 10.0, indent=12.0, gray=0.15)
                if exp:
                    _draw_wrapped(f"分步解析：{exp}", 9.5, indent=12.0, gray=0.3)
            else:
                _ensure_space(46)
                y -= 36
                c.setStrokeGray(0.85)
                c.setDash(3, 3)
                c.line(margin_x + 8, y, page_w - margin_x, y)
                c.setDash()
                y -= 10
            y -= 6

        c.save()
        return buf.getvalue()
    except Exception as exc:
        logger.warning("ReportLab Chinese PDF fallback failed: %s", exc)
        return None


def render_material_page_image(
    db: Session,
    material: StudyMaterial,
    *,
    page: int = 1,
) -> tuple[bytes, str]:
    """Return a cached JPEG/PNG image of a worksheet page (PDF page or image material)."""
    file_path = resolve_material_file_path(db, material)
    ext = file_path.suffix.lower()
    if ext in IMAGE_EXTS:
        media_type = mimetypes.guess_type(str(file_path))[0] or "image/jpeg"
        return file_path.read_bytes(), media_type

    if ext != ".pdf":
        raise ValueError("仅支持 PDF 或图片资料渲染页面截图")

    target_page = max(1, int(page))
    cache_dir = cfg_module.settings.hyperman_home / "cache" / "study_pages"
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_key = f"{material.id}_{material.content_hash[:10]}_p{target_page}.jpg"
    cache_path = cache_dir / cache_key
    if cache_path.exists() and cache_path.stat().st_size > 100:
        return cache_path.read_bytes(), "image/jpeg"

    helper = _find_ocr_binary()
    if helper is None:
        # Cross-platform PDF page rendering via pypdfium2 (Windows / Linux)
        pypdfium_imgs = _render_pdf_pages_with_pypdfium2(
            file_path, max_pages=target_page, single_page=target_page
        )
        if pypdfium_imgs:
            img_bytes = pypdfium_imgs[0][0]
            try:
                cache_path.write_bytes(img_bytes)
            except OSError:
                pass
            return img_bytes, "image/jpeg"
        raise RuntimeError(
            "当前运行环境缺少 PDF 页面渲染工具（Windows/Linux 请安装 pypdfium2）"
        )

    with tempfile.TemporaryDirectory(prefix="hyperman-page-img-") as tmpdir:
        proc = subprocess.run(
            [
                str(helper),
                "render-pdf",
                str(file_path),
                tmpdir,
                "--page",
                str(target_page),
            ],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(proc.stderr.strip() or proc.stdout.strip() or "PDF 页面渲染失败")
        meta = json.loads(proc.stdout.strip() or "{}")
        files = meta.get("files") or []
        if not meta.get("ok") or not files:
            raise RuntimeError(str(meta.get("error") or "未生成页面图片"))
        rendered = Path(files[0])
        img_bytes = rendered.read_bytes()
        try:
            cache_path.write_bytes(img_bytes)
        except OSError:
            pass
        return img_bytes, "image/jpeg"


def generate_quiz_pdf_bytes(
    db: Session,
    quiz: StudyQuiz,
    *,
    include_answers: bool = False,
) -> bytes:
    """Render a print-ready A4 Chinese PDF for a K12 quiz via native macOS CoreText helper."""
    profile = db.get(StudyProfile, quiz.profile_id)
    raw_qs = json.loads(quiz.questions_json or "[]")
    sources = json.loads(quiz.source_titles_json or "[]")

    diff_cn = {
        "basic": "基础巩固",
        "standard": "同步标准",
        "challenge": "思维拔高",
    }.get(quiz.difficulty, quiz.difficulty)

    subtitle_parts: list[str] = []
    if profile:
        subtitle_parts.append(f"{profile.name}（{profile.grade}）")
    subtitle_parts.append(f"学科：{quiz.subject}")
    subtitle_parts.append(f"难度：{diff_cn}")
    subtitle_parts.append(f"共 {quiz.total_count} 题")
    subtitle_parts.append(f"日期：{(quiz.created_at or utc_now_iso())[:10]}")
    if include_answers:
        subtitle_parts.append("【家长答案与解析版】")
    subtitle = " | ".join(subtitle_parts)
    if sources:
        src_preview = "、".join(str(s) for s in sources[:3])
        if len(sources) > 3:
            src_preview += f" 等{len(sources)}份"
        subtitle += f"\n参考校内资料：{src_preview}"

    helper = _find_ocr_binary()
    with tempfile.TemporaryDirectory(prefix="hyperman-quiz-pdf-") as tmpdir:
        tmp_path = Path(tmpdir)
        questions_payload: list[dict[str, Any]] = []
        for i, raw_item in enumerate(raw_qs, start=1):
            if not isinstance(raw_item, dict):
                continue
            item = normalize_quiz_question(
                raw_item,
                index=int(raw_item.get("index") or i),
                subject=quiz.subject,
            )
            image_path: str | None = None
            diagram_svg = item.get("diagram_svg")
            src_mat_id = item.get("source_material_id")
            src_page = item.get("source_page") or 1
            if not diagram_svg and src_mat_id:
                mat = db.get(StudyMaterial, src_mat_id)
                if mat:
                    try:
                        img_bytes, _mime = render_material_page_image(db, mat, page=src_page)
                        img_file = tmp_path / f"q_{i}_ref.jpg"
                        img_file.write_bytes(img_bytes)
                        image_path = str(img_file)
                    except Exception as exc:
                        logger.debug("Skipping worksheet figure embed for q#%d: %s", i, exc)

            questions_payload.append(
                {
                    "index": item["index"],
                    "type": item["type"],
                    "stem": item["stem"],
                    "options": item["options"],
                    "answer": item["answer"],
                    "explanation": item["explanation"],
                    "source_ref": item["source_ref"],
                    "knowledge_point": item["knowledge_point"],
                    "diagram_svg": diagram_svg,
                    "image_path": image_path,
                }
            )

        if helper is not None:
            payload = {
                "title": _clean_utf8_text(quiz.title or f"{quiz.subject}练习卷").strip(),
                "subtitle": _clean_utf8_text(subtitle).strip(),
                "include_answers": bool(include_answers),
                "questions": questions_payload,
            }
            in_path = tmp_path / "quiz.json"
            out_path = tmp_path / "quiz.pdf"
            in_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            proc = subprocess.run(
                [str(helper), "render-quiz-pdf", str(in_path), str(out_path)],
                capture_output=True,
                text=True,
                timeout=35,
                check=False,
            )
            if proc.returncode == 0 and out_path.exists():
                try:
                    meta = json.loads(proc.stdout.strip() or "{}")
                except json.JSONDecodeError:
                    meta = {"ok": True}
                if meta.get("ok"):
                    return out_path.read_bytes()
            logger.warning(
                "hyperman-ocr render-quiz-pdf failed (rc=%s): %s %s",
                proc.returncode,
                proc.stdout[:200],
                proc.stderr[:200],
            )

        # Cross-platform Chinese A4 PDF renderer via ReportLab (Windows / Linux)
        rl_bytes = _render_quiz_pdf_with_reportlab(
            title=_clean_utf8_text(quiz.title or f"{quiz.subject}练习卷").strip(),
            subtitle=_clean_utf8_text(subtitle).strip(),
            questions_payload=questions_payload,
            include_answers=bool(include_answers),
        )
        if rl_bytes:
            return rl_bytes

    fallback_lines = [
        f"Hyperman K12 Quiz: {quiz.id}",
        f"Subject: {quiz.subject} | Difficulty: {quiz.difficulty} | Total: {quiz.total_count}",
        "Note: Native macOS CoreText PDF renderer unavailable in this runtime.",
        "",
    ]
    for q in questions_payload:
        fallback_lines.append(f"{q['index']}. [{q['type']}] {q['stem'][:110]}")
        for opt in q.get("options") or []:
            fallback_lines.append(f"   {opt[:100]}")
        if include_answers and q["answer"]:
            fallback_lines.append(f"   Answer: {q['answer'][:100]}")
    return _build_minimal_ascii_pdf(fallback_lines)


def save_quiz_pdf_to_downloads(
    db: Session,
    quiz: StudyQuiz,
    *,
    include_answers: bool = False,
    open_app: bool = True,
) -> dict[str, Any]:
    """Generate quiz PDF, save into ~/Downloads (or exports), and optionally open Preview."""
    pdf_bytes = generate_quiz_pdf_bytes(db, quiz, include_answers=include_answers)
    suffix = "答案解析" if include_answers else "练习卷"
    safe_title = re.sub(r'[\\/:*?"<>|\r\n]+', "_", quiz.title or quiz.subject).strip("_")[:48]
    filename = f"{safe_title}_{suffix}.pdf"

    out_path: Path | None = None
    try:
        downloads_dir = Path.home() / "Downloads"
        if downloads_dir.is_dir():
            candidate = downloads_dir / filename
            candidate.write_bytes(pdf_bytes)
            out_path = candidate
    except OSError:
        out_path = None

    if out_path is None:
        fallback_dir = cfg_module.settings.hyperman_home / "exports"
        fallback_dir.mkdir(parents=True, exist_ok=True)
        out_path = fallback_dir / filename
        out_path.write_bytes(pdf_bytes)

    opened = False
    if open_app:
        try:
            if sys.platform == "darwin":
                subprocess.Popen(
                    ["/usr/bin/open", str(out_path)],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                opened = True
            elif sys.platform == "win32" and hasattr(os, "startfile"):
                os.startfile(str(out_path))  # type: ignore[attr-defined]
                opened = True
            elif shutil.which("xdg-open"):
                subprocess.Popen(
                    ["xdg-open", str(out_path)],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                opened = True
        except Exception as exc:
            logger.warning("Failed opening PDF in system viewer: %s", exc)

    return {
        "path": str(out_path),
        "filename": out_path.name,
        "opened": opened,
        "size_bytes": len(pdf_bytes),
    }


async def extract_question_from_upload(
    *,
    content: bytes,
    filename: str,
    subject: str = "数学",
    prefer_ai_vision: bool = False,
) -> dict[str, Any]:
    """Extract K12 question text from an uploaded photo, PDF, Word, or text file."""
    safe_name = Path(filename or "question.jpg").name
    ext = Path(safe_name).suffix.lower() or ".jpg"
    if ext not in SUPPORTED_EXTS:
        raise ValueError(
            f"暂不支持 {ext} 格式，支持拍照/图片（JPG/PNG/WEBP/HEIC）、"
            "PDF、Word（.docx/.doc）与文本。"
        )
    if len(content) > 15 * 1024 * 1024:
        raise ValueError("上传文件不能超过 15MB")
    if not content:
        raise ValueError("上传文件内容为空")

    async def _run_llm_vision(path: Path) -> tuple[str, str | None]:
        images = _collect_images_for_vision(path, max_pages=3)
        if not images:
            return "", "未能提取用于 AI 视觉识别的图像"
        system_prompt = (
            "你是一位严谨的中国 K12 学科录题助手。"
            "请将图片或试卷页面中的题目精准转录为清晰纯文本：\n"
            "1. 完整保留题干、题号、选项（A/B/C/D）、括号填空与条件数字。\n"
            "2. 数学公式、分数（如 3/4）、乘除号（×、÷）、平方根、绝对值与单位务必准确还原。\n"
            "3. 若图片包含几何图、数轴、表格或看图写话信息，"
            "请用【图示信息：...】简明补充关键条件。\n"
            "4. 若图中有孩子手写过程，请单独用【孩子已写过程：...】附在末尾，不要混入原题干。\n"
            "5. 只输出整理后的题目文本，不要添加多余寒暄。"
        )
        prompt = f"请精准识别这份「{subject}」拍照/上传文件中的题目内容。"
        try:
            text_out, _cfg = await complete_default_llm_vision(
                system_prompt=system_prompt,
                user_prompt=prompt,
                images=images,
                temperature=0.1,
                max_tokens=2000,
                timeout=75.0,
                feature="study_vision",
                source_title=f"{subject}拍照识题 · {safe_name[:40]}",
            )
            cleaned = _clean_utf8_text(text_out).strip()
            return cleaned, (None if cleaned else "多模态模型未返回题目文本")
        except Exception as exc:
            logger.warning("Tutor AI vision extract failed (%s): %s", safe_name, exc)
            return "", str(exc)[:220]

    with tempfile.TemporaryDirectory(prefix="hyperman-tutor-upload-") as tmpdir:
        tmp_path = Path(tmpdir) / f"upload{ext}"
        tmp_path.write_bytes(content)

        # 1. Word / plain text documents
        if ext not in {".pdf", *IMAGE_EXTS}:
            text, _pages, status_str, err = extract_document_text(tmp_path)
            cleaned = _clean_utf8_text(text).strip()[:8000]
            return {
                "filename": safe_name,
                "file_ext": ext,
                "ocr_engine": "document_parser" if cleaned else "none",
                "extracted_text": cleaned,
                "warning": err if (status_str != "ok" or not cleaned) else None,
            }

        # 2. Images & PDFs: support prefer_ai_vision OR fast local OCR with AI Vision fallback
        warning: str | None = None
        if prefer_ai_vision:
            ai_text, ai_err = await _run_llm_vision(tmp_path)
            if ai_text:
                return {
                    "filename": safe_name,
                    "file_ext": ext,
                    "ocr_engine": "llm_vision",
                    "extracted_text": ai_text[:8000],
                    "warning": None,
                }
            # Fallback to local parser / macOS Vision OCR
            local_text, _pages, _st, local_err = extract_document_text(tmp_path)
            cleaned = _clean_utf8_text(local_text).strip()[:8000]
            if cleaned:
                return {
                    "filename": safe_name,
                    "file_ext": ext,
                    "ocr_engine": "macos_vision" if ext in IMAGE_EXTS else "document_parser",
                    "extracted_text": cleaned,
                    "warning": (
                        f"AI 视觉精识未成功（{ai_err or '模型不支持视觉'}），"
                        "已自动回退为本地 OCR 识别。"
                    ),
                }
            return {
                "filename": safe_name,
                "file_ext": ext,
                "ocr_engine": "none",
                "extracted_text": "",
                "warning": (
                    ai_err
                    or local_err
                    or "未能识别出题目文字，请拍摄更清晰的图片或手动粘贴题目。"
                ),
            }

        # Default fast path: local parser / free offline macOS Vision OCR first
        local_text, _pages, status_str, local_err = extract_document_text(tmp_path)
        cleaned = _clean_utf8_text(local_text).strip()[:8000]
        if len(cleaned) >= 8:
            engine = "macos_vision" if ext in IMAGE_EXTS else "document_parser"
            return {
                "filename": safe_name,
                "file_ext": ext,
                "ocr_engine": engine,
                "extracted_text": cleaned,
                "warning": None,
            }

        # Automatic fallback to multimodal AI vision when local OCR is empty or unavailable
        ai_text, ai_err = await _run_llm_vision(tmp_path)
        if ai_text:
            return {
                "filename": safe_name,
                "file_ext": ext,
                "ocr_engine": "llm_vision",
                "extracted_text": ai_text[:8000],
                "warning": None,
            }

        if cleaned:
            warning = "本地 OCR 识别字数较少，建议勾选「AI 视觉精识」或补充核对题干。"
            return {
                "filename": safe_name,
                "file_ext": ext,
                "ocr_engine": "macos_vision" if ext in IMAGE_EXTS else "document_parser",
                "extracted_text": cleaned,
                "warning": warning,
            }

        return {
            "filename": safe_name,
            "file_ext": ext,
            "ocr_engine": "none",
            "extracted_text": "",
            "warning": ai_err or local_err or (
                "未能识别出题目文字，请确保图片清晰或配置支持视觉的多模态大模型。"
                if status_str != "ok"
                else "未检测到可读题目文字。"
            ),
        }
