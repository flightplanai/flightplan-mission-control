"""Single outbound HTTP entry point (httpx) with a short bounded timeout.

Tests monkeypatch :func:`request` so no real network access is required.
"""

from __future__ import annotations

from typing import Any, Dict, Optional
from urllib.parse import urlsplit, urlunsplit

import httpx

DEFAULT_TIMEOUT = 5.0


def request(
    method: str,
    url: str,
    *,
    headers: Optional[Dict[str, str]] = None,
    params: Optional[Dict[str, Any]] = None,
    json: Any = None,
    content: Any = None,
    timeout: float = DEFAULT_TIMEOUT,
) -> httpx.Response:
    with httpx.Client(follow_redirects=False, timeout=timeout) as client:
        return client.request(
            method,
            url,
            headers=headers,
            params=params,
            json=json,
            content=content,
        )


def safe_url(url: str) -> str:
    """Strip userinfo, query and fragment so URLs are safe to surface."""
    try:
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        if parsed.port:
            host = "%s:%s" % (host, parsed.port)
        return urlunsplit((parsed.scheme, host, parsed.path, "", ""))
    except Exception:
        return ""
