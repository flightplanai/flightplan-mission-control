"""Lightweight in-process event bus for cross-feature events (post-commit only).

Publishers call ``publish_event`` AFTER ``db.commit()``. Listeners receive
``(event_type, payload_dict)`` and are isolated from each other (a raising
listener never prevents other listeners or breaks the publisher's response).
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List

logger = logging.getLogger(__name__)

EventListener = Callable[[str, Dict[str, Any]], None]
_LISTENERS: List[EventListener] = []


def register_event_listener(fn: EventListener) -> None:
    if fn not in _LISTENERS:
        _LISTENERS.append(fn)


def unregister_event_listener(fn: EventListener) -> None:
    if fn in _LISTENERS:
        _LISTENERS.remove(fn)


def clear_event_listeners() -> None:
    _LISTENERS.clear()


def publish_event(event_type: str, payload: Dict[str, Any] | None = None) -> int:
    """Publish ``event_type`` synchronously to listeners; returns delivered count."""
    body: Dict[str, Any] = {
        "event": event_type,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    if payload:
        body.update(payload)
    delivered = 0
    for listener in list(_LISTENERS):
        try:
            listener(event_type, body)
            delivered += 1
        except Exception as exc:  # noqa: BLE001 - isolate listener failures
            logger.warning("Event listener failed for %s: %s", event_type, exc)
    return delivered
