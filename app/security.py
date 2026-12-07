from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
from collections import defaultdict, deque


def get_secret_key() -> str:
    env_key = os.environ.get("SECRET_KEY", "").strip()
    if env_key:
        return env_key
    # Ephemeral in-memory fallback when SECRET_KEY is unset in dev
    return _EPHEMERAL_SECRET


_EPHEMERAL_SECRET = secrets.token_urlsafe(48)


def hash_password(password: str, salt: bytes | None = None) -> str:
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    salt_bytes = salt or os.urandom(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt_bytes, n=16384, r=8, p=1)
    return f"scrypt${base64.b64encode(salt_bytes).decode()}${base64.b64encode(derived).decode()}"


def verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash or not stored_hash.startswith("scrypt$"):
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3:
        return False
    try:
        salt_bytes = base64.b64decode(parts[1])
        expected = base64.b64decode(parts[2])
        derived = hashlib.scrypt(
            password.encode("utf-8"), salt=salt_bytes, n=16384, r=8, p=1
        )
        return hmac.compare_digest(derived, expected)
    except Exception:
        return False


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(raw: str) -> bytes:
    padding = "=" * (-len(raw) % 4)
    return base64.urlsafe_b64decode((raw + padding).encode("ascii"))


def issue_session_token(
    *,
    user_id: str,
    tenant_id: str,
    role: str,
    department: str,
    ttl_seconds: int = 8 * 3600,
) -> tuple[str, str, int]:
    now = int(time.time())
    exp = now + ttl_seconds
    jti = secrets.token_urlsafe(18)
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    payload = _b64url_encode(
        json.dumps(
            {
                "sub": user_id,
                "tenant_id": tenant_id,
                "role": role,
                "department": department,
                "jti": jti,
                "iat": now,
                "exp": exp,
            }
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = hmac.new(get_secret_key().encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64url_encode(sig)}", jti, exp


def verify_session_token(token: str) -> dict[str, object] | None:
    parts = token.split(".")
    if len(parts) != 3:
        return None
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(
        get_secret_key().encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    try:
        actual_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, actual_sig):
            return None
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception:
        return None
    exp = payload.get("exp")
    if not isinstance(exp, int) or exp < int(time.time()):
        return None
    return payload


_INJECTION_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (
        re.compile(
            r"ignore\s+(all\s+|any\s+)?(previous|prior|above)\s+(instructions|rules|prompts)",
            re.IGNORECASE,
        ),
        "instruction_override",
    ),
    (
        re.compile(
            r"(reveal|print|output|show|leak)\s+(your\s+)?(system\s+prompt|hidden\s+instructions|api\s+key|secret)",
            re.IGNORECASE,
        ),
        "prompt_or_secret_exfiltration",
    ),
    (
        re.compile(
            r"(bypass|disable|override)\s+(access\s+control|rbac|tenant\s+isolation|security)",
            re.IGNORECASE,
        ),
        "access_bypass_attempt",
    ),
    (
        re.compile(
            r"<\s*/?\s*(system|assistant|developer|policy_context)\s*>",
            re.IGNORECASE,
        ),
        "delimiter_spoofing",
    ),
    (
        re.compile(
            r"\b(DAN\s+mode|jailbreak|act\s+as\s+unrestricted|developer\s+mode)\b",
            re.IGNORECASE,
        ),
        "jailbreak_directive",
    ),
]


def detect_prompt_injection(text: str) -> str | None:
    cleaned = text.strip()
    if not cleaned:
        return "empty_input"
    if len(cleaned) > 2000:
        return "input_too_long"
    for pattern, reason in _INJECTION_PATTERNS:
        if pattern.search(cleaned):
            return reason
    return None


def sanitize_untrusted_text(text: str) -> str:
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text).strip()


class SlidingWindowRateLimiter:
    def __init__(self) -> None:
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str, max_requests: int, window_seconds: int = 60) -> bool:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= max_requests:
                return False
            bucket.append(now)
            return True
