"""Zero-dependency monotonic Crockford Base32 ULID generator and UTC ISO timestamps."""

from __future__ import annotations

import os
import threading
import time
from datetime import UTC, datetime

_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_LOCK = threading.Lock()
_LAST_TS_MS = -1
_LAST_RAND = 0
_MAX_RAND = (1 << 80) - 1


def _encode_base32(value: int, length: int) -> str:
    chars = []
    for _ in range(length):
        chars.append(_ALPHABET[value & 31])
        value >>= 5
    return "".join(reversed(chars))


def new_ulid(prefix: str = "") -> str:
    """Generate a strictly monotonic, lexicographically sortable 26-char ULID."""
    global _LAST_TS_MS, _LAST_RAND
    with _LOCK:
        ts_ms = int(time.time() * 1000)
        if ts_ms <= _LAST_TS_MS:
            ts_ms = _LAST_TS_MS
            _LAST_RAND = (_LAST_RAND + 1) & _MAX_RAND
            if _LAST_RAND == 0:
                ts_ms += 1
                _LAST_TS_MS = ts_ms
        else:
            _LAST_TS_MS = ts_ms
            _LAST_RAND = int.from_bytes(os.urandom(10), "big")
        rand_int = _LAST_RAND
    uid = _encode_base32(ts_ms, 10) + _encode_base32(rand_int, 16)
    return f"{prefix}_{uid}" if prefix else uid


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(UTC).isoformat(timespec="seconds")
