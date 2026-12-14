"""Sensitive credential pattern interceptor (zero-plaintext-secret policy)."""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class SanitizerMatch:
    rule_name: str
    snippet: str


_SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("openai_or_api_sk_key", re.compile(r"\bsk-[A-Za-z0-9_\-]{8,}\b")),
    ("github_pat", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{12,}\b")),
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z_\-]{30,}\b")),
    ("hyperman_auth_token", re.compile(r"\bhm_[a-f0-9]{24,}\b")),
    ("slack_token", re.compile(r"\bxox[baprs]-[0-9A-Za-z\-]{10,}\b")),
    ("url_embedded_credentials", re.compile(r"https?://[^\s:/@]+:[^\s/@]+@[^\s/]+")),
    (
        "private_key_block",
        re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"),
    ),
    (
        "explicit_secret_assignment",
        re.compile(
            r"(?i)\b(?:password|passwd|secret|api_key|apikey|access_token)\s*[:=]\s*['\"]?[^\s'\"]{4,}"
        ),
    ),
]


class SensitiveContentError(ValueError):
    """Raised when incoming text matches a high-risk secret pattern."""

    def __init__(self, matches: list[SanitizerMatch]) -> None:
        self.matches = matches
        rules = ", ".join(sorted({m.rule_name for m in matches}))
        super().__init__(
            f"Blocked potential plaintext credential ({rules}). "
            "Store sensitive secrets in macOS Keychain or Vaultwarden instead."
        )


def scan_sensitive_text(text: str | None) -> list[SanitizerMatch]:
    if not text:
        return []
    matches: list[SanitizerMatch] = []
    for rule_name, pattern in _SECRET_PATTERNS:
        m = pattern.search(text)
        if m:
            matched = m.group(0)
            masked = matched[:6] + "***" if len(matched) > 6 else "***"
            matches.append(SanitizerMatch(rule_name=rule_name, snippet=masked))
    return matches


def assert_no_secrets(*texts: str | None) -> None:
    all_matches: list[SanitizerMatch] = []
    for text in texts:
        all_matches.extend(scan_sensitive_text(text))
    if all_matches:
        raise SensitiveContentError(all_matches)
