"""Small, process-local API security middleware.

Rate limits are deliberately per direct peer IP. Forwarded headers are not
trusted until a deployment explicitly configures a trusted proxy layer.
"""

from __future__ import annotations

import json
import math
import time
from collections import deque
from typing import Deque, Dict, Optional, Tuple

from fastapi import Request
from fastapi.responses import JSONResponse


class SlidingWindowRateLimiter:
    def __init__(self) -> None:
        self._events: Dict[str, Deque[float]] = {}

    def reset(self) -> None:
        self._events.clear()

    def clear(self, key: str) -> None:
        self._events.pop(key, None)

    def allow(
        self,
        key: str,
        limit: int,
        window_seconds: int,
        now: Optional[float] = None,
        *,
        record: bool = True,
    ) -> Tuple[bool, int]:
        current = time.monotonic() if now is None else now
        bucket = self._events.get(key) if not record else self._events.setdefault(key, deque())
        if bucket is None:
            return True, 0
        cutoff = current - window_seconds
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= limit:
            return False, max(1, math.ceil(bucket[0] + window_seconds - current))
        if not record:
            return True, 0
        bucket.append(current)
        # Bound memory on long-lived processes with many source addresses.
        if len(self._events) > 5000:
            empty = [name for name, events in self._events.items() if not events]
            for name in empty[:2000]:
                self._events.pop(name, None)
            if len(self._events) > 6000:
                for name in list(self._events)[:1000]:
                    self._events.pop(name, None)
        return True, 0


RATE_LIMITER = SlidingWindowRateLimiter()
# path -> (requests, window seconds)
RATE_RULES = {
    "/api/auth/login": (20, 300),  # applied to failed attempts per account+peer below
    "/api/auth/setup": (5, 3600),
    "/api/mc/mcp": (240, 60),
    "/api/mc/assistant/chat": (30, 60),
}
CONTENT_LENGTH_LIMITS = {
    "/api/auth/login": 32 * 1024,
    "/api/auth/setup": 32 * 1024,
    "/api/mc/mcp": 256 * 1024,
    "/api/mc/messages": 64 * 1024,
    "/api/mc/assistant/chat": 256 * 1024,
    "/api/mc/assistant/models": 32 * 1024,
}


def _json_error(status_code: int, detail: str, headers: Optional[dict] = None) -> JSONResponse:
    response = JSONResponse(status_code=status_code, content={"detail": detail}, headers=headers)
    _apply_security_headers(response)
    return response


def _apply_security_headers(response) -> None:
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Permitted-Cross-Domain-Policies"] = "none"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
    response.headers["Cache-Control"] = (
        "no-cache" if str(response.headers.get("content-type", "")).startswith("text/event-stream") else "no-store"
    )
    response.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"


async def _request_body_within_limit(request: Request, max_bytes: int) -> Optional[bytes]:
    """Buffer at most the configured body limit and replay accepted messages.

    Limited routes must be checked before their handlers run: rejecting only
    after a downstream read would still allow route side effects. The buffered
    messages never exceed ``max_bytes`` of body data, and replay retains the
    original chunk boundaries for downstream streaming consumers. Returns the
    buffered body bytes, or ``None`` when the limit is exceeded.
    """
    original_receive = request._receive
    messages = []
    received = 0

    while True:
        message = await original_receive()
        if message["type"] == "http.request":
            received += len(message.get("body", b""))
            if received > max_bytes:
                return None
            messages.append(message)
            if message.get("more_body", False):
                continue
        else:
            messages.append(message)
        break

    body_bytes = b"".join(m.get("body", b"") for m in messages if m["type"] == "http.request")
    message_index = 0

    async def replay_receive():
        nonlocal message_index
        if message_index < len(messages):
            message = messages[message_index]
            message_index += 1
            return message
        return {"type": "http.disconnect"}

    request._receive = replay_receive
    return body_bytes


async def api_security_middleware(request: Request, call_next):
    path = request.url.path
    is_login = path == "/api/auth/login"
    login_account_key: Optional[str] = None
    login_ip_key: Optional[str] = None
    login_limit = 20
    login_window = 300
    if request.method in {"POST", "PUT", "PATCH"}:
        max_bytes = CONTENT_LENGTH_LIMITS.get(path)
        raw_length = request.headers.get("content-length")
        if max_bytes is not None and raw_length:
            try:
                declared = int(raw_length)
            except ValueError:
                return _json_error(400, "Invalid Content-Length header")
            if declared > max_bytes:
                return _json_error(413, "Request body too large")

        body_bytes: Optional[bytes] = None
        if max_bytes is not None:
            body_bytes = await _request_body_within_limit(request, max_bytes)
            if body_bytes is None:
                return _json_error(413, "Request body too large")

        rule = RATE_RULES.get(path)
        if is_login and rule is not None:
            peer = request.client.host if request.client else "unknown"
            email = ""
            try:
                parsed = json.loads(body_bytes.decode("utf-8")) if body_bytes else {}
                if isinstance(parsed, dict) and isinstance(parsed.get("email"), str):
                    email = parsed["email"].strip().lower()[:320]
            except Exception:
                email = ""
            login_limit, login_window = rule
            login_account_key = f"{path}:fail-acct:{peer}:{email}"
            login_ip_key = f"{path}:fail-ip:{peer}"
            acct_ok, acct_retry = RATE_LIMITER.allow(
                login_account_key, login_limit, login_window, record=False
            )
            ip_ok, ip_retry = RATE_LIMITER.allow(
                login_ip_key, login_limit * 5, login_window, record=False
            )
            if not (acct_ok and ip_ok):
                return _json_error(
                    429,
                    "Rate limit exceeded; retry later",
                    {"Retry-After": str(max(acct_retry, ip_retry))},
                )
        elif rule is not None:
            peer = request.client.host if request.client else "unknown"
            allowed, retry_after = RATE_LIMITER.allow(f"{path}:{peer}", *rule)
            if not allowed:
                return _json_error(
                    429,
                    "Rate limit exceeded; retry later",
                    {"Retry-After": str(retry_after)},
                )

    response = await call_next(request)
    if is_login:
        if response.status_code == 401 and login_account_key is not None and login_ip_key is not None:
            RATE_LIMITER.allow(login_account_key, login_limit, login_window)
            RATE_LIMITER.allow(login_ip_key, login_limit * 5, login_window)
        elif 200 <= response.status_code < 300 and login_account_key is not None:
            RATE_LIMITER.clear(login_account_key)
    if path.startswith("/api/"):
        _apply_security_headers(response)
    return response
