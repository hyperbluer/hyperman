"""Outbound URL SSRF guard, short-lived scoped tokens, and atomic secret file I/O."""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import os
import socket
import tempfile
import time
from pathlib import Path
from urllib.parse import urlparse

_METADATA_IPS = {
    ipaddress.ip_address("169.254.169.254"),
    ipaddress.ip_address("100.100.100.200"),
}


def _is_blocked_ip(
    ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address, *, allow_private: bool
) -> bool:
    if (
        ip_obj in _METADATA_IPS
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_unspecified
    ):
        return True
    if not allow_private and (ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_reserved):
        return True
    return False


def validate_outbound_url(
    url: str,
    *,
    allow_private: bool = False,
    allowed_host_suffixes: tuple[str, ...] | None = None,
) -> str:
    """Validate an outbound HTTP(S) URL against SSRF and scheme injection."""
    cleaned = (url or "").strip()
    if not cleaned or any(ch.isspace() or ord(ch) < 32 for ch in cleaned):
        raise ValueError("Invalid URL: empty or contains control/whitespace characters")

    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"}:
        raise ValueError(f"Unsupported URL scheme: {parsed.scheme!r} (only http/https allowed)")

    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise ValueError("Invalid URL: missing hostname")

    if allowed_host_suffixes:
        if not any(host == s or host.endswith(f".{s}") for s in allowed_host_suffixes):
            raise ValueError(f"Host {host!r} is not in the allowed domain list")

    # Reject raw metadata hostnames
    if host in {"metadata.google.internal", "metadata.goog", "instance-data"}:
        raise ValueError(f"Blocked metadata host: {host}")

    # Direct IP literal check
    try:
        ip_obj = ipaddress.ip_address(host)
        if _is_blocked_ip(ip_obj, allow_private=allow_private):
            raise ValueError(f"Blocked outbound IP address: {host}")
        return cleaned
    except ValueError as exc:
        if "Blocked" in str(exc):
            raise

    # Block localhost names unless explicitly permitted (e.g. local Ollama LLM)
    if not allow_private and (host == "localhost" or host.endswith(".localhost")):
        raise ValueError(f"Blocked loopback hostname: {host}")

    # Best-effort DNS resolution check (do not fail offline unit tests when DNS is mocked)
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except OSError:
        return cleaned

    for info in infos:
        sockaddr = info[4]
        if not sockaddr:
            continue
        addr_str = sockaddr[0]
        try:
            ip_obj = ipaddress.ip_address(addr_str)
        except ValueError:
            continue
        if _is_blocked_ip(ip_obj, allow_private=allow_private):
            raise ValueError(f"Blocked outbound target {host!r} resolving to {addr_str}")

    return cleaned


def make_scoped_token(secret: str, scope: str, ttl_seconds: int = 3600) -> str:
    """Issue a short-lived HMAC-SHA256 token bound to a single resource scope."""
    exp = int(time.time()) + max(60, ttl_seconds)
    msg = f"{scope}:{exp}".encode()
    sig = hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()[:32]
    return f"hm_sc_{exp}_{sig}"


def verify_scoped_token(secret: str, scope: str, token: str) -> bool:
    """Verify a short-lived scoped token for the given resource scope."""
    raw = (token or "").strip()
    if not raw.startswith("hm_sc_"):
        return False
    parts = raw.split("_")
    if len(parts) != 4:
        return False
    _, _, exp_str, sig = parts
    try:
        exp = int(exp_str)
    except ValueError:
        return False
    if exp < int(time.time()):
        return False
    msg = f"{scope}:{exp}".encode()
    expected = hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()[:32]
    return hmac.compare_digest(sig, expected)


def write_secret_file(path: Path, content: str) -> None:
    """Atomically write a secret file with 0o600 permissions (no 0644 TOCTOU window)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if os.name != "nt":
        try:
            os.chmod(path.parent, 0o700)
        except OSError:
            pass
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        if os.name != "nt":
            try:
                os.fchmod(fd, 0o600)
            except OSError:
                pass
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, path)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise
