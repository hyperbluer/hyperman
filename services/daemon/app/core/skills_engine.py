"""Personal Skills / Slash Prompt Library with Knowledge Notes sync (v0.3.0 P1-2)."""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config as cfg_module
from app.core.ids import new_ulid, utc_now_iso
from app.core.obsidian_sync import obsidian_sync
from app.core.sanitizer import assert_no_secrets
from app.db.models import PersonalSkill, SystemSetting

logger = logging.getLogger("hyperman.skills")

_SKILLS_SEEDED_KEY = "builtin_skills_seeded_v1"

BUILTIN_SKILLS: list[dict[str, Any]] = [
    {
        "slug": "fin-report",
        "name": "财报五维速读",
        "description": "从商业模式、增长质量、盈利能力、估值边际与风险证伪五维拆解财报/研报",
        "category": "investing",
        "prompt_template": (
            "请结合我提供的财报/研报资料或标的名称，按以下五个维度做结构化速读：\n"
            "1. 核心业绩与超预期/不及预期亮点（营收、利润、现金流）；\n"
            "2. 商业模式与竞争壁垒变化；\n"
            "3. 关键领先指标与景气度信号；\n"
            "4. 估值安全边际与机构关注焦点；\n"
            "5. 最大风险点与后续可验证的证伪指标。\n\n"
            "研究对象/资料：{{input}}"
        ),
        "recommended_tools": ["web_search", "read_web_pages", "list_invest_assets"],
    },
    {
        "slug": "weekly-report",
        "name": "周报提炼与润色",
        "description": "汇总本周进展、量化成果、关键卡点与下周计划，输出清爽专业的职场周报",
        "category": "work",
        "prompt_template": (
            "请结合我的待办与情景记忆，以及我补充的要点，整理一份简洁专业、突出结果的周报：\n"
            "- 本周核心产出（按影响力排序，尽量量化）；\n"
            "- 跨团队协作与推进中事项；\n"
            "- 风险/需要协调的卡点；\n"
            "- 下周 Top 3 聚焦计划。\n\n"
            "补充要点：{{input}}"
        ),
        "recommended_tools": ["list_todos", "list_memory_episodes"],
    },
    {
        "slug": "meeting-notes",
        "name": "会议纪要提炼",
        "description": "从零散笔记/语音转写中提炼核心结论、明确 Action Items 与负责人",
        "category": "work",
        "prompt_template": (
            "请将以下会议记录/语音转写提炼为结构化会议纪要：\n"
            "1. 一句话会议目标与核心结论；\n"
            "2. 关键讨论要点与共识/分歧；\n"
            "3. 行动清单 Action Items（事项 / 预期时间 / 建议转为待办的条目）。\n\n"
            "原始记录：{{input}}"
        ),
        "recommended_tools": ["create_todo", "create_obsidian_note"],
    },
    {
        "slug": "deep-research",
        "name": "联网深度调研简报",
        "description": "多源联网搜索 + 深度阅读网页正文，输出带引用编号的客观调研报告",
        "category": "research",
        "prompt_template": (
            "请针对以下主题先执行联网搜索并深度阅读 2–3 篇高可信度一手来源，"
            "输出一份带 [1]、[2] 来源标注的结构化调研简报：\n"
            "1. 核心事实与最新进展；\n"
            "2. 主流观点/方案对比表；\n"
            "3. 关键数据与局限性；\n"
            "4. 可落地的建议结论。\n\n"
            "调研主题：{{input}}"
        ),
        "recommended_tools": ["web_search", "read_web_pages"],
    },
    {
        "slug": "code-review",
        "name": "代码安全与架构审查",
        "description": "重点检查边界条件、并发隐患、安全漏洞、性能瓶颈与可维护性",
        "category": "dev",
        "prompt_template": (
            "请以资深架构师与安全工程师视角审查以下代码/方案：\n"
            "1. 高危安全与权限边界问题（注入/越权/密钥泄漏/SSRF 等）；\n"
            "2. 逻辑 Bug、边界条件与并发竞态隐患；\n"
            "3. 性能与内存优化建议；\n"
            "4. 给出精炼的改进代码示例。\n\n"
            "待审查内容：{{input}}"
        ),
        "recommended_tools": [],
    },
    {
        "slug": "en-email",
        "name": "英文商务邮件改写",
        "description": "将中文想法或草稿润色为地道、得体、清晰的英文邮件（附简洁版与正式版）",
        "category": "work",
        "prompt_template": (
            "请将以下内容改写为自然、专业、不生硬的英文商务邮件：\n"
            "- 提供 1 个【专业正式版】与 1 个【简明 Slack/短邮件版】；\n"
            "- 附推荐邮件主题行（Subject）。\n\n"
            "原始意图/草稿：{{input}}"
        ),
        "recommended_tools": [],
    },
    {
        "slug": "k12-guide",
        "name": "K12 亲子启发讲题",
        "description": "严格紧扣课内方法不超纲，输出「家长速看」与「引导孩子思考」双话术",
        "category": "study",
        "prompt_template": (
            "请针对这道中小学题目，按以下结构帮家长辅导孩子（严格遵守对应年级课内方法，绝不超纲）：\n"
            "1. 【家长速看】核心考点、解题思路与标准答案；\n"
            "2. 【启发引导话术】分 3 步用生活化类比和提问引导孩子自己想明白；\n"
            "3. 【易错提醒】孩子最容易踩的坑 + 1 道同类举一反三小练习。\n\n"
            "题目内容：{{input}}"
        ),
        "recommended_tools": ["add_study_mistake"],
    },
]


def slugify_skill_name(raw: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9\u4e00-\u9fff_-]+", "-", (raw or "").strip().lower()).strip("-")
    if not clean:
        return f"skill-{new_ulid()[-6:].lower()}"
    return clean[:64]


def skill_to_dict(s: PersonalSkill) -> dict[str, Any]:
    try:
        tools = json.loads(s.recommended_tools_json) if s.recommended_tools_json else []
    except json.JSONDecodeError:
        tools = []
    return {
        "id": s.id,
        "slug": s.slug,
        "name": s.name,
        "description": s.description,
        "category": s.category,
        "prompt_template": s.prompt_template,
        "recommended_tools": tools,
        "is_builtin": bool(s.is_builtin),
        "enabled": bool(s.enabled),
        "obsidian_note_id": s.obsidian_note_id,
        "created_at": s.created_at,
        "updated_at": s.updated_at,
    }


def ensure_builtin_skills(db: Session) -> None:
    """Idempotently seed built-in personal skills once."""
    if db.get(SystemSetting, _SKILLS_SEEDED_KEY) is not None:
        return
    now = utc_now_iso()
    for item in BUILTIN_SKILLS:
        existing = db.scalar(select(PersonalSkill).where(PersonalSkill.slug == item["slug"]))
        if existing is None:
            db.add(
                PersonalSkill(
                    id=new_ulid("skl"),
                    slug=item["slug"],
                    name=item["name"],
                    description=item["description"],
                    category=item["category"],
                    prompt_template=item["prompt_template"],
                    recommended_tools_json=json.dumps(
                        item.get("recommended_tools") or [], ensure_ascii=False
                    ),
                    is_builtin=1,
                    enabled=1,
                    created_at=now,
                    updated_at=now,
                )
            )
    db.add(
        SystemSetting(
            key=_SKILLS_SEEDED_KEY,
            value=json.dumps({"seeded_at": now}, ensure_ascii=False),
            updated_at=now,
        )
    )
    db.commit()


def sync_skills_to_obsidian(db: Session) -> dict[str, Any]:
    """Export all enabled personal skills to Knowledge Notes under Hyperman/Skills/."""
    if not cfg_module.settings.obsidian_vault_path:
        raise RuntimeError("尚未配置知识笔记目录（OBSIDIAN_VAULT_PATH），请先在系统设置配置。")

    skills = list(
        db.scalars(
            select(PersonalSkill)
            .where(PersonalSkill.enabled == 1)
            .order_by(PersonalSkill.is_builtin.desc(), PersonalSkill.id.asc())
        ).all()
    )
    synced = 0
    for sk in skills:
        assert_no_secrets(sk.name, sk.prompt_template)
        body = (
            f"# {sk.name}\n\n"
            f"- **快捷指令**：`/{sk.slug}`\n"
            f"- **分类**：`{sk.category}`\n"
            + (f"- **简介**：{sk.description}\n" if sk.description else "")
            + "\n## 提示词模板\n\n"
            f"{sk.prompt_template}\n"
        )
        doc = obsidian_sync.create_or_append_structured_note(
            db,
            subdir="Skills",
            filename=sk.slug,
            doc_type="skill",
            title=sk.name,
            body=body,
            tags=["skill", sk.category],
            extra_frontmatter={"skill_id": sk.id, "skill_slug": sk.slug},
            append_if_exists=False,
        )
        sk.obsidian_note_id = doc.id
        sk.updated_at = utc_now_iso()
        synced += 1
    db.commit()
    return {"ok": True, "synced": synced, "subdir": "Skills"}


_VALID_SKILL_CATEGORIES = {"work", "investing", "research", "dev", "study", "general"}


async def distill_conversation_to_skill(
    db: Session,
    *,
    conv_title: str,
    messages: list[dict[str, str]],
    save: bool = False,
) -> dict[str, Any]:
    """Summarize an AI conversation into a reusable Personal Skill (with fallback)."""
    from app.core.llm_client import complete_default_llm_json

    cleaned_msgs = [
        {"role": m.get("role", "user"), "content": str(m.get("content") or "").strip()}
        for m in messages
        if str(m.get("content") or "").strip()
    ]
    if not cleaned_msgs:
        raise ValueError("当前对话暂无可总结的消息内容")

    # Condense recent turns within a safe character budget
    transcript_lines: list[str] = []
    budget = 7500
    for item in cleaned_msgs[-24:]:
        speaker = "用户" if item["role"] == "user" else "AI助手"
        snippet = item["content"][:1200]
        line = f"【{speaker}】{snippet}"
        if budget - len(line) < 0 and transcript_lines:
            break
        transcript_lines.append(line)
        budget -= len(line)
    transcript = "\n\n".join(transcript_lines)

    generated_by_llm = False
    draft: dict[str, Any] | None = None
    llm_res = await complete_default_llm_json(
        system_prompt=(
            "你是个人知识与工作流提炼专家。"
            "请将下面这段 AI 对话总结提炼成一个可复用的「本地个人技能（Skill）」。\n"
            "要求：\n"
            "1. 提取对话中行之有效的思考框架、分析维度、输出格式与约束规范，"
            "剔除一次性闲聊与敏感信息；\n"
            "2. prompt_template 必须是可直接复用的高质量中文提示词模板，"
            "末尾保留 `{{input}}` 占位符供日后传入新内容；\n"
            "3. slug 必须为简短英文小写或短横线标识（如 `cruise-stock-scan`、`weekly-brief`）；\n"
            "4. category 从 work / investing / research / dev / study / general 中选一项；\n"
            "5. 仅输出严格 JSON："
            '{"name": "技能名称", "slug": "short-slug", "description": "一句话简介", '
            '"category": "work|investing|research|dev|study|general", '
            '"prompt_template": "结构化模板...\\n\\n待处理内容：{{input}}"}'
        ),
        user_prompt=f"对话标题：{conv_title}\n\n对话记录：\n{transcript}",
        temperature=0.2,
        max_tokens=1200,
        timeout=45.0,
        feature="internal",
        source_title=f"对话转技能 · {conv_title[:48]}",
    )
    if llm_res is not None:
        parsed, _cfg = llm_res
        if isinstance(parsed, dict) and str(parsed.get("prompt_template") or "").strip():
            cat = str(parsed.get("category") or "general").strip().lower()
            if cat not in _VALID_SKILL_CATEGORIES:
                cat = "general"
            name_val = str(parsed.get("name") or conv_title or "对话提炼技能").strip()[:80]
            slug_val = slugify_skill_name(str(parsed.get("slug") or name_val))
            tmpl = str(parsed.get("prompt_template") or "").strip()
            if "{{input}}" not in tmpl:
                tmpl = f"{tmpl}\n\n补充输入：{{{{input}}}}"
            draft = {
                "name": name_val,
                "slug": slug_val,
                "description": str(parsed.get("description") or "").strip()[:200]
                or f"由对话「{conv_title[:32]}」自动提炼的可复用技能",
                "category": cat,
                "prompt_template": tmpl,
                "recommended_tools": [],
            }
            generated_by_llm = True

    if draft is None:
        # Deterministic offline fallback when no LLM is configured or LLM fails
        first_user = next(
            (m["content"] for m in cleaned_msgs if m["role"] == "user"),
            conv_title or "对话任务",
        )
        last_asst = next(
            (m["content"] for m in reversed(cleaned_msgs) if m["role"] == "assistant"),
            "",
        )
        clean_title = (conv_title or first_user.splitlines()[0]).strip()[:40] or "对话提炼技能"
        summary_hint = last_asst[:500].strip()
        tmpl_lines = [
            f"请参考以下已验证的思路与结构，针对新输入执行「{clean_title}」任务：",
            "",
            f"- 原始任务目标：{first_user[:240]}",
        ]
        if summary_hint:
            tmpl_lines.append(f"- 参考输出框架与要点：\n{summary_hint}")
        tmpl_lines.extend(["", "请按清晰结构输出可执行结论。", "", "待处理内容：{{input}}"])
        draft = {
            "name": clean_title,
            "slug": slugify_skill_name(clean_title),
            "description": f"由对话「{clean_title}」整理生成的本地技能模板",
            "category": "general",
            "prompt_template": "\n".join(tmpl_lines),
            "recommended_tools": [],
        }

    assert_no_secrets(draft["name"], draft["description"], draft["prompt_template"])

    if not save:
        return {
            "saved": False,
            "generated_by_llm": generated_by_llm,
            "draft": draft,
            "skill": None,
        }

    ensure_builtin_skills(db)
    slug = draft["slug"]
    if db.scalar(select(PersonalSkill).where(PersonalSkill.slug == slug)) is not None:
        slug = f"{slug}-{new_ulid()[-4:].lower()}"
    now = utc_now_iso()
    skill = PersonalSkill(
        id=new_ulid("skl"),
        slug=slug,
        name=draft["name"],
        description=draft["description"],
        category=draft["category"],
        prompt_template=draft["prompt_template"],
        recommended_tools_json=json.dumps(draft.get("recommended_tools") or [], ensure_ascii=False),
        is_builtin=0,
        enabled=1,
        created_at=now,
        updated_at=now,
    )
    db.add(skill)
    db.commit()
    db.refresh(skill)
    skill_data = skill_to_dict(skill)
    return {
        "saved": True,
        "generated_by_llm": generated_by_llm,
        "draft": {**draft, "slug": slug},
        "skill": skill_data,
    }
