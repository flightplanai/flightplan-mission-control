"""In-process, thread-safe event hub for Mission Control SSE and push wake-ups.

Subscribers receive events on bounded ``queue.Queue(maxsize=100)`` queues. A
slow subscriber's full queue drops events only for that subscriber; publishing
never blocks or raises into the originating HTTP request.
"""

from __future__ import annotations

import asyncio
import json
import queue
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Dict, Optional

from . import schemas
from .serializers import serialize_directive, serialize_message
from .push_webhook import dispatch_webhook

QUEUE_MAXSIZE = 100
DEFAULT_KEEPALIVE_SECONDS = 15.0

# Event types fan-out rules:
# - operator subscribers: every published event type
# - agent subscribers:
#     message.created   -> only inbound messages targeting this agent (not its own replies)
#     directive.created -> directives targeted at this agent
#     directive.updated -> directives targeted at this agent
#     task.updated      -> tasks whose agent_id (assignee) matches this agent


@dataclass(eq=False)
class Subscription:
    kind: str  # "operator" or "agent"
    agent_id: Optional[str] = None
    token: int = 0
    queue: "queue.Queue[Dict[str, Any]]" = field(
        default_factory=lambda: queue.Queue(maxsize=QUEUE_MAXSIZE)
    )


class EventHub:
    def __init__(self, maxsize: int = QUEUE_MAXSIZE) -> None:
        self.maxsize = maxsize
        self._lock = threading.Lock()
        self._subscribers: Dict[int, Subscription] = {}
        self._next_token = 0

    def subscribe(self, kind: str = "operator", agent_id: Optional[str] = None) -> Subscription:
        sub = Subscription(kind=kind, agent_id=agent_id)
        sub.queue = queue.Queue(maxsize=self.maxsize)
        with self._lock:
            self._next_token += 1
            sub.token = self._next_token
            self._subscribers[sub.token] = sub
        return sub

    def unsubscribe(self, sub: Subscription) -> None:
        with self._lock:
            self._subscribers.pop(sub.token, None)

    def subscriber_count(self) -> int:
        with self._lock:
            return len(self._subscribers)

    @staticmethod
    def _matches(sub: Subscription, event_type: str, data: Dict[str, Any], agent_id: Optional[str]) -> bool:
        if sub.kind == "operator":
            return True
        target_agent = sub.agent_id
        if not target_agent:
            return False
        if event_type == "message.created":
            return data.get("agent_id") == target_agent and data.get("sender_type") != "agent"
        if event_type in ("directive.created", "directive.updated"):
            return (agent_id or data.get("agent_id")) == target_agent
        if event_type == "task.updated":
            return (data.get("agent_id") or agent_id) == target_agent
        # Default for agent streams: only explicitly targeted custom events.
        return bool(agent_id) and agent_id == target_agent

    def publish(
        self, event_type: str, data: Dict[str, Any], agent_id: Optional[str] = None
    ) -> int:
        """Non-blocking fan-out. Returns how many subscriber queues accepted it."""
        delivered = 0
        with self._lock:
            subscribers = list(self._subscribers.values())
        for sub in subscribers:
            if not self._matches(sub, event_type, data, agent_id):
                continue
            try:
                sub.queue.put_nowait({"type": event_type, "data": data})
                delivered += 1
            except queue.Full:
                # Slow subscriber only: drop for it, never block the publisher.
                continue
        return delivered


hub = EventHub()


def subscribe(kind: str = "operator", agent_id: Optional[str] = None) -> Subscription:
    return hub.subscribe(kind=kind, agent_id=agent_id)


def unsubscribe(sub: Subscription) -> None:
    hub.unsubscribe(sub)


def publish(event_type: str, data: Dict[str, Any], agent_id: Optional[str] = None) -> int:
    return hub.publish(event_type, data, agent_id=agent_id)


# -- typed emit helpers (call AFTER db.commit()) ----------------------------


def emit_message_created(message: Any) -> Dict[str, Any]:
    data = schemas.MessageOut(**serialize_message(message)).model_dump(mode="json")
    hub.publish("message.created", data, agent_id=data.get("agent_id"))
    dispatch_webhook("message.created", data)
    return data


def emit_task_updated(task: Any) -> Dict[str, Any]:
    data = {
        "id": task.id,
        "title": task.title,
        "status": task.status,
        "agent_id": task.assignee_agent_id,
    }
    hub.publish("task.updated", data, agent_id=task.assignee_agent_id)
    return data


def emit_directive(event_type: str, directive: Any) -> Dict[str, Any]:
    data = schemas.DirectiveOut(**serialize_directive(directive)).model_dump(mode="json")
    hub.publish(event_type, data, agent_id=data.get("agent_id"))
    dispatch_webhook(event_type, data)
    return data


# -- SSE framing --------------------------------------------------------------


def format_sse(event_type: str, data: Dict[str, Any]) -> str:
    payload = json.dumps({"type": event_type, "data": data}, ensure_ascii=False, default=str)
    return f"event: {event_type}\ndata: {payload}\n\n"


async def sse_event_generator(
    sub: Subscription,
    *,
    keepalive_seconds: float = DEFAULT_KEEPALIVE_SECONDS,
    request: Any = None,
):
    """Yield SSE frames for ``sub`` and always unsubscribe on exit/cancel.

    Pulls from the bounded subscriber queue via ``asyncio.to_thread`` (in short
    0.25s slices) so that client disconnects are noticed within ~0.25s even when
    no events are flowing, ``: ping`` keepalives are emitted every
    ``keepalive_seconds``, and cancelled thread-pool workers never linger for
    the full keepalive interval.
    """
    try:
        yield ": connected\n\n"
        next_ping = time.monotonic() + keepalive_seconds
        while True:
            if request is not None:
                try:
                    if await request.is_disconnected():
                        break
                except Exception:  # noqa: BLE001 - disconnect probe must not kill stream
                    pass
            remaining = next_ping - time.monotonic()
            if remaining <= 0:
                next_ping = time.monotonic() + keepalive_seconds
                yield ": ping\n\n"
                continue
            try:
                item = await asyncio.to_thread(sub.queue.get, timeout=min(0.25, remaining))
            except queue.Empty:
                continue
            next_ping = time.monotonic() + keepalive_seconds
            yield format_sse(item["type"], item["data"])
    finally:
        hub.unsubscribe(sub)
