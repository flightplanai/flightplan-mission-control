"""Fire-and-forget outbound webhook push notifications.

When ``FMC_PUSH_WEBHOOK_URLS`` is configured, committed message and directive
events are POSTed as ``{"type": ..., "data": ...}`` JSON on daemon background
threads so originating HTTP requests are never delayed by slow receivers.
"""

from __future__ import annotations

import logging
import threading
from typing import Any, Dict, Iterable, List, Optional
from urllib.parse import urlparse

import httpx

from .config import get_settings

logger = logging.getLogger("fmc.push_webhook")

WEBHOOK_TIMEOUT_SECONDS = 3.0


def deliver_webhooks_sync(
    urls: Iterable[str],
    event_type: str,
    data: Dict[str, Any],
    *,
    timeout: float = WEBHOOK_TIMEOUT_SECONDS,
    client_factory: Any = None,
) -> int:
    """POST one event to each URL synchronously, swallowing delivery errors.

    Returns the number of HTTP responses with status < 400. Never logs message
    bodies or URL query strings (which may carry credentials).
    """
    payload = {"type": event_type, "data": data}
    delivered = 0
    factory = client_factory or httpx.Client
    for url in urls:
        target_host = urlparse(url).hostname or "configured-webhook"
        try:
            with factory(timeout=timeout) as client:
                response = client.post(url, json=payload)
            if response.status_code < 400:
                delivered += 1
            else:
                logger.warning(
                    "push webhook %s returned HTTP %s", target_host, response.status_code
                )
        except Exception as exc:  # noqa: BLE001 - delivery must never propagate
            logger.warning(
                "push webhook %s delivery failed: %s", target_host, type(exc).__name__
            )
    return delivered


def dispatch_webhook(
    event_type: str,
    data: Dict[str, Any],
    *,
    urls: Optional[List[str]] = None,
    timeout: float = WEBHOOK_TIMEOUT_SECONDS,
) -> Optional[threading.Thread]:
    """Schedule webhook delivery on a daemon thread and return immediately.

    Returns the started thread (useful for tests to ``join``) or ``None`` when no
    webhook URLs are configured.
    """
    target_urls = list(urls) if urls is not None else list(get_settings().push_webhook_urls or [])
    if not target_urls:
        return None
    thread = threading.Thread(
        target=deliver_webhooks_sync,
        args=(target_urls, event_type, data),
        kwargs={"timeout": timeout},
        name="fmc-webhook-push",
        daemon=True,
    )
    thread.start()
    return thread
