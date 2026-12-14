"""Multi-Agent Adapter Hub: Antigravity (CLI/SDK) / Codex / CodeBuddy + Approval Gate + Git Diff."""

from __future__ import annotations

import asyncio
import importlib.util
import json
import logging
import os
import platform
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.ws import event_hub
from app.config import settings
from app.core.ids import new_ulid, utc_now_iso
from app.core.notifier import dispatch_notification
from app.db.database import get_session_factory
from app.db.models import AgentAuditLog, AgentSession
from app.schemas import AgentGitDiffResponse, AgentPrereqItem, AgentProviderInfo

logger = logging.getLogger("hyperman.agents")

_HIGH_RISK_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("recursive_force_delete", re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f\b|\brm\s+-rf\b", re.I)),
    ("git_force_push", re.compile(r"\bgit\s+push\s+[^\n]*(--force|-f)\b", re.I)),
    ("git_hard_reset", re.compile(r"\bgit\s+reset\s+--hard\b", re.I)),
    ("sudo_elevation", re.compile(r"\bsudo\s+", re.I)),
    ("disk_or_dd_overwrite", re.compile(r"\b(mkfs|dd\s+if=|diskutil\s+erase)\b", re.I)),
    ("drop_database", re.compile(r"\bdrop\s+(table|database)\b", re.I)),
]


def _no_window_kwargs() -> dict[str, Any]:
    """Suppress console window flashes when spawning subprocesses on Windows."""
    if sys.platform == "win32":
        flag = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        return {"creationflags": flag}
    return {}


def _normalize_exec_cmd(cmd: list[str]) -> list[str]:
    """Wrap .cmd/.bat shims via cmd.exe on Windows so create_subprocess_exec works reliably."""
    if sys.platform == "win32" and cmd and cmd[0].lower().endswith((".cmd", ".bat")):
        return ["cmd", "/C", *cmd]
    return cmd


def _extra_bin_dirs() -> list[str]:
    home = Path.home()
    if sys.platform == "win32":
        dirs: list[str] = [
            str(home / ".local" / "bin"),
            str(home / ".cargo" / "bin"),
            str(home / ".codebuddy" / "bin"),
            str(home / ".opencode" / "bin"),
            str(home / ".gemini" / "antigravity" / "bin"),
        ]
        appdata = os.environ.get("APPDATA", "").strip()
        if appdata:
            dirs.insert(0, str(Path(appdata) / "npm"))
        local_appdata = os.environ.get("LOCALAPPDATA", "").strip()
        if local_appdata:
            dirs.append(str(Path(local_appdata) / "Programs"))
            dirs.append(str(Path(local_appdata) / "Microsoft" / "WinGet" / "Links"))
        return dirs
    return [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        str(home / ".local" / "bin"),
        str(home / ".cargo" / "bin"),
        str(home / ".codebuddy" / "bin"),
        str(home / ".opencode" / "bin"),
        str(home / ".gemini" / "antigravity" / "bin"),
        str(home / "Library" / "Application Support" / "Antigravity" / "bin"),
        "/Applications/Codex.app/Contents/Resources",
    ]


def _expanded_path() -> str:
    current = os.environ.get("PATH", "")
    parts = [p for p in current.split(os.pathsep) if p]
    for d in _extra_bin_dirs():
        if d not in parts and Path(d).exists():
            parts.insert(0, d)
    return os.pathsep.join(parts)


def _which_expanded(binary: str, explicit_env: str | None = None) -> str | None:
    if explicit_env:
        candidate = os.environ.get(explicit_env, "").strip()
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return candidate
    return shutil.which(binary, path=_expanded_path())


_PROXY_CACHE: tuple[str, float, dict[str, str]] | None = None
_PROXY_CACHE_TTL_S = 30.0
_SAFE_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9._:/-]{1,160}$")
_AGENT_RUN_TIMEOUT_S = 1800.0
_AGENT_MAX_STORED_LINES = 4000


def _detect_system_proxy() -> dict[str, str]:
    """Detect active OS HTTP/HTTPS proxy (macOS scutil / Windows Registry) with 30s TTL cache."""
    global _PROXY_CACHE
    if os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy"):
        return {}
    sysname = platform.system()
    now = time.monotonic()
    if (
        _PROXY_CACHE is not None
        and _PROXY_CACHE[0] == sysname
        and (now - _PROXY_CACHE[1]) < _PROXY_CACHE_TTL_S
    ):
        return dict(_PROXY_CACHE[2])
    if sysname == "Darwin":
        try:
            proc = subprocess.run(["scutil", "--proxy"], capture_output=True, text=True, timeout=2)
            out = proc.stdout
            env_updates: dict[str, str] = {}
            http_on = re.search(r"HTTPEnable\s*:\s*1", out)
            http_host = re.search(r"HTTPProxy\s*:\s*(\S+)", out)
            http_port = re.search(r"HTTPPort\s*:\s*(\d+)", out)
            if http_on and http_host and http_port:
                url = f"http://{http_host.group(1)}:{http_port.group(1)}"
                env_updates["http_proxy"] = url
                env_updates["HTTP_PROXY"] = url

            https_on = re.search(r"HTTPSEnable\s*:\s*1", out)
            https_host = re.search(r"HTTPSProxy\s*:\s*(\S+)", out)
            https_port = re.search(r"HTTPSPort\s*:\s*(\d+)", out)
            if https_on and https_host and https_port:
                url = f"http://{https_host.group(1)}:{https_port.group(1)}"
                env_updates["https_proxy"] = url
                env_updates["HTTPS_PROXY"] = url
            _PROXY_CACHE = (sysname, now, env_updates)
            return dict(env_updates)
        except Exception:
            return {}

    if sysname == "Windows":
        try:
            proxies = urllib.request.getproxies()
            env_updates = {}
            http_url = str(proxies.get("http") or "").strip()
            https_url = str(proxies.get("https") or http_url).strip()
            if http_url:
                if "://" not in http_url:
                    http_url = f"http://{http_url}"
                env_updates["http_proxy"] = http_url
                env_updates["HTTP_PROXY"] = http_url
            if https_url:
                if "://" not in https_url:
                    https_url = f"http://{https_url}"
                env_updates["https_proxy"] = https_url
                env_updates["HTTPS_PROXY"] = https_url
            return env_updates
        except Exception:
            return {}

    return {}


# Backwards-compatible alias used by llm_client / invest_engine
_detect_macos_system_proxy = _detect_system_proxy


def _subprocess_env() -> dict[str, str]:
    env = dict(os.environ)
    env["PATH"] = _expanded_path()
    for k, v in _detect_macos_system_proxy().items():
        env.setdefault(k, v)
    return env


def _gemini_api_key() -> str:
    return (
        os.environ.get("GEMINI_API_KEY", "").strip()
        or os.environ.get("GOOGLE_API_KEY", "").strip()
        or ""
    )


def _has_antigravity_sdk() -> bool:
    return importlib.util.find_spec("google.antigravity") is not None


def detect_high_risk_operations(prompt: str) -> list[str]:
    hits: list[str] = []
    for name, pattern in _HIGH_RISK_PATTERNS:
        if pattern.search(prompt):
            hits.append(name)
    return hits


_CLI_VERSION_CACHE: dict[str, tuple[float, str | None]] = {}


def _probe_cli_version(binary_path: str | None) -> str | None:
    if not binary_path:
        return None
    try:
        mtime = Path(binary_path).stat().st_mtime
    except OSError:
        return None
    cached = _CLI_VERSION_CACHE.get(binary_path)
    if cached and cached[0] == mtime:
        return cached[1]
    ver: str | None = None
    try:
        proc = subprocess.run(
            _normalize_exec_cmd([binary_path, "--version"]),
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=2.5,
            env=_subprocess_env(),
            check=False,
            **_no_window_kwargs(),
        )
        raw = (proc.stdout or proc.stderr or "").strip()
        if raw:
            first_line = raw.splitlines()[0].strip()
            ver = first_line[:80]
    except Exception:
        ver = None
    _CLI_VERSION_CACHE[binary_path] = (mtime, ver)
    return ver


def detect_providers() -> list[AgentProviderInfo]:
    agy_bin = _which_expanded("agy")
    sdk_installed = _has_antigravity_sdk()
    gemini_key = _gemini_api_key()
    agy_available = bool(agy_bin) or (sdk_installed and bool(gemini_key))
    agy_mode = (
        "agy_cli"
        if agy_bin
        else ("python_sdk" if sdk_installed and gemini_key else "sdk_needs_GEMINI_API_KEY")
    )

    codex_bin = _which_expanded("codex", explicit_env="CODEX_CLI_PATH")
    codebuddy_bin = _which_expanded("codebuddy", explicit_env="CODEBUDDY_CLI_PATH")
    opencode_bin = _which_expanded("opencode", explicit_env="OPENCODE_CLI_PATH")

    node_bin = _which_expanded("node")
    npm_bin = _which_expanded("npm")
    brew_bin = _which_expanded("brew")
    winget_bin = _which_expanded("winget") if sys.platform == "win32" else None
    git_bin = _which_expanded("git")
    is_win = sys.platform == "win32"

    pkg_mgr_label = "winget / npm" if is_win else "Homebrew / npm"
    pkg_mgr_installed = bool((winget_bin if is_win else brew_bin) or npm_bin)
    pkg_mgr_detail = (
        (winget_bin or npm_bin or "建议安装 Node.js 或使用 winget")
        if is_win
        else (brew_bin or npm_bin or "建议安装 Homebrew 或 Node.js")
    )
    node_hint = (
        "需通过 winget install OpenJS.NodeJS.LTS 安装"
        if is_win
        else "需通过 brew install node 安装"
    )

    agy_missing: list[str] = []
    if not agy_bin and not (sdk_installed and gemini_key):
        agy_missing.append("Antigravity CLI (`agy`) 未安装或未加入 PATH")
        if sdk_installed and not gemini_key:
            agy_missing.append("或配置 `GEMINI_API_KEY` 以启用 Python SDK 兜底")

    codex_missing: list[str] = []
    if not codex_bin:
        if not node_bin or not npm_bin:
            codex_missing.append("Node.js (>=18) / npm 未安装（安装 Codex CLI 前置）")
        codex_missing.append("Codex CLI (`codex`) 未安装")

    codebuddy_missing: list[str] = []
    if not codebuddy_bin:
        if not node_bin or not npm_bin:
            codebuddy_missing.append("Node.js (>=18) / npm 未安装（安装 CodeBuddy CLI 前置）")
        codebuddy_missing.append("CodeBuddy CLI (`codebuddy`) 未安装")

    opencode_missing: list[str] = []
    if not opencode_bin:
        if not pkg_mgr_installed:
            opencode_missing.append(f"{pkg_mgr_label} 未安装")
        opencode_missing.append("OpenCode CLI (`opencode`) 未安装")

    return [
        AgentProviderInfo(
            provider="antigravity",
            display_name="Antigravity (agy CLI / Python SDK)",
            available=agy_available,
            binary_path=agy_bin or ("google-antigravity SDK" if sdk_installed else None),
            version=_probe_cli_version(agy_bin) if agy_bin else None,
            mode=agy_mode,
            missing_items=agy_missing,
            prerequisites=[
                AgentPrereqItem(
                    name="Antigravity CLI (agy)",
                    installed=bool(agy_bin),
                    detail=agy_bin or "未在 PATH 中找到",
                ),
                AgentPrereqItem(
                    name="google-antigravity Python SDK",
                    installed=sdk_installed,
                    detail="已内置" if sdk_installed else "未安装",
                ),
                AgentPrereqItem(
                    name="Git",
                    installed=bool(git_bin),
                    detail=git_bin or "用于 Diff 审阅与一键提交",
                ),
            ],
            install_command=(
                "Antigravity IDE → Install 'agy' command in PATH"
                if is_win
                else "brew install --cask antigravity-cli"
            ),
            auth_command="agy auth login",
            check_command="agy --version",
            docs_url="https://antigravity.google",
            setup_steps=[
                (
                    "安装官方命令行：在 Antigravity IDE 命令面板执行 "
                    "`Install 'agy' command in PATH`（macOS 亦可执行 "
                    "`brew install --cask antigravity-cli`）。"
                ),
                (
                    "完成账号登录：在终端运行 `agy auth login`，"
                    "或直接登录本机 Antigravity IDE（CLI 自动复用登录态）。"
                ),
                (
                    "（可选兜底）若暂不装 CLI，可在 `~/.hyperman/.env` 中配置 "
                    "`GEMINI_API_KEY` 启用 Python SDK 模式。"
                ),
                "运行 `agy --version` 验证成功后，点击本页「重新检测」即可启用。",
            ],
            notes=(
                "Hyperman 通过 `agy --output-format json [--conversation <id>] -p <prompt>` "
                "自动保持多轮上下文。"
            ),
        ),
        AgentProviderInfo(
            provider="codex",
            display_name="Codex CLI (codex exec --json)",
            available=bool(codex_bin),
            binary_path=codex_bin,
            version=_probe_cli_version(codex_bin),
            mode="exec_json",
            missing_items=codex_missing,
            prerequisites=[
                AgentPrereqItem(
                    name="Node.js (>=18)",
                    installed=bool(node_bin),
                    detail=node_bin or node_hint,
                ),
                AgentPrereqItem(
                    name="npm",
                    installed=bool(npm_bin),
                    detail=npm_bin or "随 Node.js 一同安装",
                ),
                AgentPrereqItem(
                    name="Codex CLI (codex)",
                    installed=bool(codex_bin),
                    detail=codex_bin or "未检测到 codex 命令",
                ),
            ],
            install_command="npm install -g @openai/codex",
            auth_command="codex login",
            check_command="codex --version",
            docs_url="https://github.com/openai/codex",
            setup_steps=[
                f"确认已安装 Node.js 18+（{node_hint}）。",
                "全局安装 Codex CLI：`npm install -g @openai/codex`。",
                (
                    "完成鉴权登录：终端运行 `codex login` 登录 ChatGPT 账号，"
                    "或在环境中配置 `OPENAI_API_KEY`。"
                ),
                (
                    "若二进制位于自定义目录，可在 `~/.hyperman/.env` "
                    "设置 `CODEX_CLI_PATH=/path/to/codex`。"
                ),
            ],
            notes=(
                "Hyperman 使用 `codex exec --json --skip-git-repo-check` 与 "
                "`codex exec resume` 实现无交互多轮任务编排。"
            ),
        ),
        AgentProviderInfo(
            provider="codebuddy",
            display_name="CodeBuddy CLI (codebuddy -p --output-format json)",
            available=bool(codebuddy_bin),
            binary_path=codebuddy_bin,
            version=_probe_cli_version(codebuddy_bin),
            mode="print_json",
            missing_items=codebuddy_missing,
            prerequisites=[
                AgentPrereqItem(
                    name="Node.js (>=18)",
                    installed=bool(node_bin),
                    detail=node_bin or node_hint,
                ),
                AgentPrereqItem(
                    name="npm",
                    installed=bool(npm_bin),
                    detail=npm_bin or "随 Node.js 一同安装",
                ),
                AgentPrereqItem(
                    name="CodeBuddy CLI (codebuddy)",
                    installed=bool(codebuddy_bin),
                    detail=codebuddy_bin or "未检测到 codebuddy 命令",
                ),
            ],
            install_command="npm install -g @tencent-ai/codebuddy-code",
            auth_command="codebuddy",
            check_command="codebuddy --version",
            docs_url="https://copilot.tencent.com/cli/",
            setup_steps=[
                f"确认已安装 Node.js 18+（{node_hint}）。",
                "全局安装腾讯 CodeBuddy CLI：`npm install -g @tencent-ai/codebuddy-code`。",
                (
                    "首次使用请在终端运行 `codebuddy`，按提示浏览器扫码/微信登录"
                    "（或配置 `CODEBUDDY_API_KEY`）。"
                ),
                "登录完成后点击本页「重新检测」，如需自定义路径可配置 `CODEBUDDY_CLI_PATH`。",
            ],
            notes=(
                "Hyperman 通过 `codebuddy -p --output-format json [--resume <session_id>]` "
                "调度任务并记录审计日志。"
            ),
        ),
        AgentProviderInfo(
            provider="opencode",
            display_name="OpenCode CLI (opencode run --format json)",
            available=bool(opencode_bin),
            binary_path=opencode_bin,
            version=_probe_cli_version(opencode_bin),
            mode="run_json",
            missing_items=opencode_missing,
            prerequisites=[
                AgentPrereqItem(
                    name=pkg_mgr_label,
                    installed=pkg_mgr_installed,
                    detail=pkg_mgr_detail,
                ),
                AgentPrereqItem(
                    name="OpenCode CLI (opencode)",
                    installed=bool(opencode_bin),
                    detail=opencode_bin or "未检测到 opencode 命令",
                ),
                AgentPrereqItem(
                    name="Git",
                    installed=bool(git_bin),
                    detail=git_bin or "用于 Diff 审阅与一键提交",
                ),
            ],
            install_command=(
                "npm install -g opencode-ai"
                if is_win
                else "brew install opencode  # 或 npm install -g opencode-ai"
            ),
            auth_command="opencode auth login",
            check_command="opencode --version",
            docs_url="https://opencode.ai/docs",
            setup_steps=[
                (
                    "安装 OpenCode CLI：`npm install -g opencode-ai`"
                    "（macOS 亦可使用 `brew install opencode`）。"
                ),
                (
                    "配置模型与凭证：运行 `opencode auth login` "
                    "绑定 OpenAI / Claude / Gemini / DeepSeek / 本地 Ollama。"
                ),
                "运行 `opencode --version` 确认可用后，点击「重新检测」即可开始派发编码任务。",
            ],
            notes=(
                "Hyperman 通过 `opencode run --format json [--session <id>]` "
                "执行编码任务并支持跨轮会话续接。"
            ),
        ),
    ]


def append_audit_log(
    db: Session,
    *,
    session_id: str,
    event_type: str,
    summary: str,
    detail: dict[str, Any] | None = None,
) -> AgentAuditLog:
    log = AgentAuditLog(
        id=new_ulid("alog"),
        session_id=session_id,
        event_type=event_type,
        summary=summary[:500],
        detail_json=json.dumps(detail, ensure_ascii=False) if detail is not None else None,
        created_at=utc_now_iso(),
    )
    db.add(log)
    db.commit()
    db.refresh(log)
    return log


def inspect_workspace_diff(session: AgentSession) -> AgentGitDiffResponse:
    ws = Path(session.workspace_path).expanduser()
    if not ws.exists() or not (ws / ".git").exists():
        return AgentGitDiffResponse(
            session_id=session.id,
            workspace_path=str(ws),
            is_git_repo=False,
            branch=session.git_branch,
            changed_files=[],
            unified_diff="",
        )

    try:
        branch_proc = subprocess.run(
            ["git", "-C", str(ws), "rev-parse", "--abbrev-ref", "HEAD"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        branch = branch_proc.stdout.strip() or session.git_branch

        status_proc = subprocess.run(
            ["git", "-C", str(ws), "status", "--short"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        changed = [line.strip() for line in status_proc.stdout.splitlines() if line.strip()]

        diff_proc = subprocess.run(
            ["git", "-C", str(ws), "diff", "--no-color"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        unified = diff_proc.stdout[:40000]
        return AgentGitDiffResponse(
            session_id=session.id,
            workspace_path=str(ws),
            is_git_repo=True,
            branch=branch,
            changed_files=changed,
            unified_diff=unified,
        )
    except Exception as exc:
        logger.warning("Git diff failed for %s: %s", ws, exc)
        return AgentGitDiffResponse(
            session_id=session.id,
            workspace_path=str(ws),
            is_git_repo=True,
            branch=session.git_branch,
            changed_files=[],
            unified_diff=f"(Git diff failed: {exc})",
        )


def commit_workspace_changes(db: Session, session: AgentSession, message: str) -> dict[str, Any]:
    ws = Path(session.workspace_path).expanduser()
    if not (ws / ".git").exists():
        raise RuntimeError(f"Workspace is not a Git repository: {ws}")

    subprocess.run(["git", "-C", str(ws), "add", "-A"], check=True, capture_output=True, text=True)
    proc = subprocess.run(
        ["git", "-C", str(ws), "commit", "-m", message],
        capture_output=True,
        text=True,
        timeout=20,
    )
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout).strip()
        raise RuntimeError(detail or "git commit failed")

    append_audit_log(
        db,
        session_id=session.id,
        event_type="file_diff",
        summary=f"Committed changes: {message}",
        detail={"stdout": proc.stdout.strip()},
    )
    return {"status": "committed", "output": proc.stdout.strip()}


def _parse_codex_jsonl(lines: list[str]) -> tuple[str, str | None, float]:
    """Extract clean agent_message reply, thread_id, and rough token cost from Codex JSONL."""
    messages: list[str] = []
    thread_id: str | None = None
    est_cost_usd = 0.0

    for line in lines:
        stripped = line.strip()
        if not stripped.startswith("{"):
            continue
        try:
            evt = json.loads(stripped)
        except json.JSONDecodeError:
            continue
        etype = evt.get("type")
        if etype == "thread.started" and evt.get("thread_id"):
            thread_id = str(evt["thread_id"])
        elif etype == "item.completed":
            item = evt.get("item") or {}
            if item.get("type") == "agent_message" and item.get("text"):
                messages.append(str(item["text"]))
        elif etype == "turn.completed":
            usage = evt.get("usage") or {}
            in_tok = float(usage.get("input_tokens") or 0)
            out_tok = float(usage.get("output_tokens") or 0)
            est_cost_usd += (in_tok * 0.000002) + (out_tok * 0.000008)

    return "\n\n".join(messages).strip(), thread_id, round(est_cost_usd, 4)


def _parse_codebuddy_json(lines: list[str]) -> tuple[str, str | None, float]:
    """Extract reply, session_id, and estimated cost from `codebuddy -p --output-format json`."""
    payload: dict[str, Any] | None = None
    for line in reversed(lines):
        stripped = line.strip()
        if not stripped.startswith("{"):
            continue
        try:
            candidate = json.loads(stripped)
        except json.JSONDecodeError:
            continue
        if isinstance(candidate, dict) and any(
            k in candidate for k in ("result", "response", "text", "content", "session_id", "error")
        ):
            payload = candidate
            break

    if payload is None and lines:
        joined = "\n".join(lines).strip()
        if joined.startswith("{"):
            try:
                parsed = json.loads(joined)
                if isinstance(parsed, dict):
                    payload = parsed
            except json.JSONDecodeError:
                pass

    if not payload:
        return "\n".join(lines[-40:]).strip(), None, 0.0

    session_id = str(payload.get("session_id") or payload.get("conversation_id") or "").strip()
    reply = str(
        payload.get("result")
        or payload.get("response")
        or payload.get("text")
        or payload.get("content")
        or ""
    ).strip()
    if not reply and payload.get("error"):
        err = payload["error"]
        reply = str(err.get("message") if isinstance(err, dict) else err)

    cost = float(payload.get("total_cost_usd") or payload.get("cost_usd") or 0.0)
    if cost <= 0 and isinstance(payload.get("usage"), dict):
        usage = payload["usage"]
        in_tok = float(usage.get("input_tokens") or usage.get("prompt_tokens") or 0)
        out_tok = float(usage.get("output_tokens") or usage.get("completion_tokens") or 0)
        cost = (in_tok * 0.000001) + (out_tok * 0.000004)
    return reply, (session_id or None), round(cost, 4)


def _parse_opencode_jsonl(lines: list[str]) -> tuple[str, str | None, float]:
    """Extract assistant reply, sessionID, and cost from `opencode run --format json` JSONL."""
    texts: list[str] = []
    errors: list[str] = []
    session_id: str | None = None
    est_cost_usd = 0.0

    for line in lines:
        stripped = line.strip()
        if not stripped.startswith("{"):
            continue
        try:
            evt = json.loads(stripped)
        except json.JSONDecodeError:
            continue
        if not isinstance(evt, dict):
            continue

        part = evt.get("part") if isinstance(evt.get("part"), dict) else {}
        sid = evt.get("sessionID") or evt.get("session_id") or part.get("sessionID")
        if sid and not session_id:
            session_id = str(sid).strip()

        etype = str(evt.get("type") or "").lower()
        if etype == "text":
            txt = str(part.get("text") or evt.get("text") or "").strip()
            if txt:
                texts.append(txt)
        elif etype in {"message", "assistant", "result"}:
            txt = str(
                part.get("text")
                or evt.get("content")
                or evt.get("text")
                or evt.get("result")
                or ""
            ).strip()
            if txt:
                texts.append(txt)
        elif etype == "step_finish":
            step_cost = float(part.get("cost") or evt.get("cost") or 0.0)
            if step_cost > 0:
                est_cost_usd += step_cost
            elif isinstance(part.get("tokens"), dict):
                toks = part["tokens"]
                in_tok = float(toks.get("input") or 0)
                out_tok = float(toks.get("output") or 0)
                est_cost_usd += (in_tok * 0.000002) + (out_tok * 0.000008)
        elif etype == "error":
            err = evt.get("error") or part.get("error") or evt.get("message")
            if isinstance(err, dict):
                data = err.get("data") if isinstance(err.get("data"), dict) else {}
                msg = str(data.get("message") or err.get("message") or err.get("name") or "")
            else:
                msg = str(err or "")
            if msg.strip():
                errors.append(msg.strip())

    reply = "\n\n".join(texts).strip()
    if not reply and errors:
        reply = "\n".join(errors)
    if not reply and lines:
        reply = "\n".join(lines[-40:]).strip()
    return reply, session_id, round(est_cost_usd, 4)


def _parse_agy_json(lines: list[str]) -> tuple[str, str | None, float]:
    """Extract clean response, conversation_id, and rough cost from `agy --output-format json`."""
    payload: dict[str, Any] | None = None

    for line in reversed(lines):
        stripped = line.strip()
        if not stripped.startswith("{"):
            continue
        try:
            candidate = json.loads(stripped)
        except json.JSONDecodeError:
            continue
        if isinstance(candidate, dict) and (
            "response" in candidate or "conversation_id" in candidate or "error" in candidate
        ):
            payload = candidate
            break

    if payload is None and lines:
        try:
            candidate = json.loads("\n".join(lines).strip())
            if isinstance(candidate, dict):
                payload = candidate
        except json.JSONDecodeError:
            payload = None

    if payload is None:
        return "\n".join(lines[-40:]).strip(), None, 0.0

    reply_text = str(payload.get("response") or payload.get("error") or "").strip()
    conv_id = str(payload["conversation_id"]) if payload.get("conversation_id") else None
    usage = payload.get("usage") or {}
    in_tok = float(usage.get("input_tokens") or 0)
    out_tok = float(usage.get("output_tokens") or 0)
    think_tok = float(usage.get("thinking_tokens") or 0)
    est_cost_usd = (in_tok * 0.00000125) + ((out_tok + think_tok) * 0.00001)
    return reply_text, conv_id, round(est_cost_usd, 4)


class AgentExecutionHub:
    """Manages running local agent subprocesses/SDK sessions, safety gates, and live WS updates."""

    def __init__(self) -> None:
        self._running_procs: dict[str, asyncio.subprocess.Process] = {}
        self._running_tasks: dict[str, asyncio.Task[None]] = {}

    def _build_command(
        self,
        provider: str,
        prompt: str,
        *,
        workspace_path: str,
        external_session_id: str | None = None,
    ) -> list[str] | None:
        ws = str(Path(workspace_path).expanduser())
        if provider == "codex":
            binary = _which_expanded("codex", explicit_env="CODEX_CLI_PATH")
            if not binary:
                return None
            safe_ext_id = (
                external_session_id
                if external_session_id and _SAFE_SESSION_ID_RE.match(external_session_id)
                else None
            )
            if safe_ext_id:
                return [
                    binary,
                    "exec",
                    "resume",
                    "--json",
                    "--skip-git-repo-check",
                    safe_ext_id,
                    "--",
                    prompt,
                ]
            return [
                binary,
                "exec",
                "--json",
                "--skip-git-repo-check",
                "-C",
                ws,
                "--",
                prompt,
            ]
        if provider == "codebuddy":
            binary = _which_expanded("codebuddy", explicit_env="CODEBUDDY_CLI_PATH")
            if not binary:
                return None
            cmd = [binary, "-p", "--output-format", "json"]
            if external_session_id and _SAFE_SESSION_ID_RE.match(external_session_id):
                cmd.extend(["--resume", external_session_id])
            cmd.extend(["--", prompt])
            return cmd
        if provider == "opencode":
            binary = _which_expanded("opencode", explicit_env="OPENCODE_CLI_PATH")
            if not binary:
                return None
            cmd = [binary, "run", "--format", "json"]
            if Path(ws).exists():
                cmd.extend(["--dir", ws])
            if external_session_id:
                cmd.extend(["--session", external_session_id])
            cmd.extend(["--", prompt])
            return cmd
        if provider == "antigravity":
            binary = _which_expanded("agy")
            if not binary:
                return None
            cmd = [binary, "--output-format", "json"]
            if external_session_id:
                cmd.extend(["--conversation", external_session_id])
            cmd.extend(["-p", prompt])
            return cmd
        return None

    async def submit_prompt(
        self,
        db: Session,
        session: AgentSession,
        *,
        prompt: str,
        require_approval: bool = False,
        dry_run: bool = False,
    ) -> AgentSession:
        append_audit_log(
            db,
            session_id=session.id,
            event_type="prompt",
            summary=prompt[:240],
            detail={"prompt": prompt, "dry_run": dry_run},
        )

        risks = detect_high_risk_operations(prompt)
        if risks or require_approval:
            approval_payload = {
                "prompt": prompt,
                "risk_flags": risks or ["manual_approval_requested"],
                "requested_at": utc_now_iso(),
                "dry_run": dry_run,
            }
            session.status = "waiting_approval"
            session.pending_approval_json = json.dumps(approval_payload, ensure_ascii=False)
            session.updated_at = utc_now_iso()
            db.commit()
            db.refresh(session)

            append_audit_log(
                db,
                session_id=session.id,
                event_type="tool_call",
                summary=f"高危指令已拦截，等待审批: {', '.join(approval_payload['risk_flags'])}",
                detail=approval_payload,
            )
            await dispatch_notification(
                title=f"Agent 等待审批：{session.title}",
                body=(
                    f"[{session.provider}] 命中策略 {approval_payload['risk_flags']}，"
                    "请一键 Allow/Deny。"
                ),
                severity="critical",
                deep_link="/agents",
            )
            await event_hub.broadcast(
                "agent.approval_required",
                {
                    "session_id": session.id,
                    "provider": session.provider,
                    "title": session.title,
                    "pending_approval": approval_payload,
                },
            )
            return session

        return await self._launch_execution(db, session, prompt=prompt, dry_run=dry_run)

    async def resolve_approval(
        self,
        db: Session,
        session: AgentSession,
        *,
        decision: str,
        feedback: str | None = None,
    ) -> AgentSession:
        if not session.pending_approval_json:
            raise RuntimeError("No pending approval for this session")

        pending = json.loads(session.pending_approval_json)
        session.pending_approval_json = None
        session.updated_at = utc_now_iso()

        if decision == "deny":
            session.status = "idle"
            db.commit()
            db.refresh(session)
            append_audit_log(
                db,
                session_id=session.id,
                event_type="approval_denied",
                summary=f"已拒绝执行{f': {feedback}' if feedback else ''}",
                detail={"pending": pending, "feedback": feedback},
            )
            await event_hub.broadcast(
                "agent.updated",
                {"session_id": session.id, "status": session.status},
            )
            return session

        append_audit_log(
            db,
            session_id=session.id,
            event_type="approval_granted",
            summary=f"审批通过，开始执行{f' ({feedback})' if feedback else ''}",
            detail={"pending": pending, "feedback": feedback},
        )
        prompt = str(pending.get("prompt") or "")
        if feedback:
            prompt = f"{prompt}\n\n[User Approval Guidance]: {feedback}"
        return await self._launch_execution(
            db,
            session,
            prompt=prompt,
            dry_run=bool(pending.get("dry_run", False)),
        )

    async def _launch_execution(
        self,
        db: Session,
        session: AgentSession,
        *,
        prompt: str,
        dry_run: bool,
    ) -> AgentSession:
        session.status = "running"
        session.updated_at = utc_now_iso()
        db.commit()
        db.refresh(session)

        await event_hub.broadcast(
            "agent.updated",
            {"session_id": session.id, "status": "running"},
        )

        # 1. Antigravity Python SDK path when `agy` CLI isn't installed
        if not dry_run and session.provider == "antigravity" and not _which_expanded("agy"):
            api_key = _gemini_api_key()
            if _has_antigravity_sdk() and api_key:
                task = asyncio.create_task(
                    self._run_antigravity_sdk(
                        session.id,
                        session.workspace_path,
                        prompt,
                        api_key,
                        session.external_session_id,
                    )
                )
                self._running_tasks[session.id] = task
                return session

        cmd = (
            None
            if dry_run
            else self._build_command(
                session.provider,
                prompt,
                workspace_path=session.workspace_path,
                external_session_id=session.external_session_id,
            )
        )
        if cmd is None:
            if dry_run:
                reason = "Dry-run mode enabled"
            elif session.provider == "antigravity":
                reason = (
                    "未检测到 `agy` CLI 且未配置 `GEMINI_API_KEY`。"
                    "请在 `~/.hyperman/.env` 中添加 `GEMINI_API_KEY=...`（即可启用已内置的 "
                    "google-antigravity SDK），或安装 `agy` CLI 后重启守护进程。"
                )
            elif session.provider == "opencode":
                reason = (
                    "未在 PATH 中找到 `opencode` CLI"
                    "（可运行 `brew install opencode` 或 "
                    "`curl -fsSL https://opencode.ai/install | bash` 安装）"
                )
            else:
                reason = (
                    f"未在 PATH 中找到 `{session.provider}` CLI"
                    "（如 CodeBuddy 需安装 `npm i -g @tencent-ai/codebuddy-code`）"
                )
            append_audit_log(
                db,
                session_id=session.id,
                event_type="tool_call" if dry_run else "error",
                summary=f"[{session.provider}] {reason}",
                detail={"workspace": session.workspace_path, "prompt": prompt},
            )
            session.status = "done" if dry_run else "failed"
            session.updated_at = utc_now_iso()
            db.commit()
            db.refresh(session)
            await event_hub.broadcast(
                "agent.updated",
                {"session_id": session.id, "status": session.status},
            )
            return session

        task = asyncio.create_task(
            self._run_subprocess(session.id, session.workspace_path, session.provider, cmd)
        )
        self._running_tasks[session.id] = task
        return session

    async def _run_antigravity_sdk(
        self,
        session_id: str,
        workspace_path: str,
        prompt: str,
        api_key: str,
        external_session_id: str | None,
    ) -> None:
        factory = get_session_factory()
        ws = str(Path(workspace_path).expanduser())
        final_status = "done"
        reply_chunks: list[str] = []
        error_msg = ""
        new_conv_id = external_session_id

        # Ensure proxy env vars are visible to google-antigravity runtime
        for k, v in _detect_macos_system_proxy().items():
            os.environ.setdefault(k, v)

        try:
            from google.antigravity import Agent, CapabilitiesConfig, LocalAgentConfig

            cfg = LocalAgentConfig(
                workspaces=[ws] if Path(ws).exists() else None,
                capabilities=CapabilitiesConfig(),
                api_key=api_key,
                conversation_id=external_session_id or None,
                save_dir=str(settings.hyperman_home / "antigravity_sessions"),
            )
            async with Agent(cfg) as agent:
                resp = await agent.chat(prompt)
                async for tok in resp:
                    reply_chunks.append(tok)
                    await event_hub.broadcast(
                        "agent.log",
                        {"session_id": session_id, "line": tok[:500]},
                    )
                conv_id = getattr(agent, "conversation_id", None)
                if conv_id:
                    new_conv_id = str(conv_id)
        except asyncio.CancelledError:
            final_status = "idle"
            error_msg = "Stopped by user"
        except Exception as exc:
            final_status = "failed"
            error_msg = str(exc)
        finally:
            self._running_tasks.pop(session_id, None)

        reply_text = "".join(reply_chunks).strip()
        with factory() as db:
            sess = db.get(AgentSession, session_id)
            if sess:
                sess.status = final_status
                if new_conv_id:
                    sess.external_session_id = new_conv_id
                sess.updated_at = utc_now_iso()
                db.commit()
                append_audit_log(
                    db,
                    session_id=session_id,
                    event_type="error" if final_status == "failed" else "tool_call",
                    summary=error_msg or (reply_text[:300] if reply_text else "[antigravity] 完成"),
                    detail={"reply": reply_text, "error": error_msg or None},
                )
        await event_hub.broadcast(
            "agent.updated",
            {"session_id": session_id, "status": final_status},
        )

    async def _run_subprocess(
        self,
        session_id: str,
        workspace_path: str,
        provider: str,
        cmd: list[str],
    ) -> None:
        ws = Path(workspace_path).expanduser()
        cwd = str(ws) if ws.exists() else None
        factory = get_session_factory()
        lines: list[str] = []
        final_status = "done"
        error_msg = ""

        proc: asyncio.subprocess.Process | None = None
        try:
            exec_cmd = _normalize_exec_cmd(cmd)
            proc = await asyncio.create_subprocess_exec(
                *exec_cmd,
                cwd=cwd,
                env=_subprocess_env(),
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                limit=4 * 1024 * 1024,
                **_no_window_kwargs(),
            )
            self._running_procs[session_id] = proc
            assert proc.stdout is not None
            deadline = time.monotonic() + _AGENT_RUN_TIMEOUT_S
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError(
                        f"Agent execution timed out after {int(_AGENT_RUN_TIMEOUT_S)}s"
                    )
                raw_line = await asyncio.wait_for(proc.stdout.readline(), timeout=remaining)
                if not raw_line:
                    break
                text = raw_line.decode("utf-8", errors="replace").rstrip()
                if text:
                    if len(lines) >= _AGENT_MAX_STORED_LINES:
                        del lines[: _AGENT_MAX_STORED_LINES // 4]
                    lines.append(text)
                    await event_hub.broadcast(
                        "agent.log",
                        {"session_id": session_id, "line": text[:500]},
                    )
            rc = await asyncio.wait_for(proc.wait(), timeout=15.0)
            if rc != 0:
                final_status = "failed"
                last_err = lines[-1] if lines else ""
                error_msg = f"Process exited with code {rc}" + (
                    f": {last_err[:240]}" if last_err else ""
                )
        except asyncio.CancelledError:
            if proc and proc.returncode is None:
                try:
                    proc.terminate()
                except ProcessLookupError:
                    pass
            final_status = "idle"
            error_msg = "Stopped by user"
        except Exception as exc:
            if proc and proc.returncode is None:
                try:
                    proc.terminate()
                except ProcessLookupError:
                    pass
            final_status = "failed"
            error_msg = str(exc)
        finally:
            self._running_procs.pop(session_id, None)
            self._running_tasks.pop(session_id, None)

        reply_text = ""
        thread_id: str | None = None
        cost_delta = 0.0
        if provider == "codex":
            reply_text, thread_id, cost_delta = _parse_codex_jsonl(lines)
        elif provider == "antigravity":
            reply_text, thread_id, cost_delta = _parse_agy_json(lines)
        elif provider == "codebuddy":
            reply_text, thread_id, cost_delta = _parse_codebuddy_json(lines)
        elif provider == "opencode":
            reply_text, thread_id, cost_delta = _parse_opencode_jsonl(lines)
        else:
            reply_text = "\n".join(lines[-40:]).strip()

        with factory() as db:
            sess = db.get(AgentSession, session_id)
            if sess:
                sess.status = final_status
                if thread_id:
                    sess.external_session_id = thread_id
                if cost_delta > 0:
                    sess.estimated_cost_usd = round(
                        (sess.estimated_cost_usd or 0.0) + cost_delta, 4
                    )
                sess.updated_at = utc_now_iso()
                db.commit()
                summary = error_msg or (
                    reply_text[:300] if reply_text else f"[{provider}] 执行完成 ({len(lines)} 行)"
                )
                append_audit_log(
                    db,
                    session_id=session_id,
                    event_type="error" if final_status == "failed" else "tool_call",
                    summary=summary,
                    detail={"reply": reply_text, "tail": lines[-25:]},
                )
        await event_hub.broadcast(
            "agent.updated",
            {"session_id": session_id, "status": final_status},
        )

    async def stop_session(self, db: Session, session: AgentSession) -> AgentSession:
        proc = self._running_procs.pop(session.id, None)
        if proc and proc.returncode is None:
            try:
                proc.terminate()
                try:
                    await asyncio.wait_for(proc.wait(), timeout=3.0)
                except TimeoutError:
                    proc.kill()
            except ProcessLookupError:
                pass
        task = self._running_tasks.pop(session.id, None)
        if task and not task.done():
            task.cancel()

        session.status = "idle"
        session.pending_approval_json = None
        session.updated_at = utc_now_iso()
        db.commit()
        db.refresh(session)
        append_audit_log(
            db,
            session_id=session.id,
            event_type="error",
            summary="用户手动中止了 Agent 会话",
        )
        await event_hub.broadcast("agent.updated", {"session_id": session.id, "status": "idle"})
        return session

    def recover_stale_sessions(self, db: Session) -> int:
        """Reset sessions left stuck in 'running' after an unexpected daemon restart."""
        stale = db.scalars(select(AgentSession).where(AgentSession.status == "running")).all()
        now = utc_now_iso()
        for sess in stale:
            sess.status = "idle"
            sess.updated_at = now
        if stale:
            db.commit()
        return len(stale)

    async def shutdown(self) -> None:
        """Gracefully terminate all running agent subprocesses on daemon shutdown."""
        for proc in list(self._running_procs.values()):
            if proc.returncode is None:
                try:
                    proc.terminate()
                except ProcessLookupError:
                    pass
        for task in list(self._running_tasks.values()):
            if not task.done():
                task.cancel()
        self._running_procs.clear()
        self._running_tasks.clear()


agent_hub = AgentExecutionHub()
