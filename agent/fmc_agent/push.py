"""SSE push listener that wakes the polling agent loop immediately on events.

The listener runs in a daemon thread, parses SSE frames from
``GET /api/mc/agents/{agent_id}/events`` and sets a shared ``threading.Event``
wake flag on message, task and directive events. Polling remains authoritative:
the main loop still runs every ``poll_interval`` even if SSE is down.
"""

from __future__ import annotations

import json
import logging
import threading
from typing import Any, Dict, Iterable, Iterator, List, Optional, Tuple
from urllib.parse import quote

import httpx

from . import __version__

WAKE_EVENT_TYPES = {"directive.created", "directive.updated", "message.created", "task.updated"}


def iter_sse_events(lines: Iterable[str]) -> Iterator[Tuple[str, str]]:
    """Yield ``(event_name, data_text)`` from an SSE line stream.

    Supports multi-line ``data:`` fields, ignores ``:`` comment/keepalive lines
    and other field types, and dispatches on blank lines. ``event:`` defaults to
    ``"message"`` when omitted by the server.
    """
    event_name = "message"
    data_lines: List[str] = []
    saw_field = False

    def _flush() -> Optional[Tuple[str, str]]:
        nonlocal event_name, data_lines, saw_field
        if not data_lines:
            event_name = "message"
            saw_field = False
            return None
        item = (event_name or "message", "\n".join(data_lines))
        event_name = "message"
        data_lines = []
        saw_field = False
        return item

    for raw_line in lines:
        line = raw_line.rstrip("\r\n")
        if line == "":
            flushed = _flush()
            if flushed is not None:
                yield flushed
            continue
        if line.startswith(":"):
            continue
        field, sep, value = line.partition(":")
        if not sep:
            value = ""
        if value.startswith(" "):
            value = value[1:]
        if field == "event":
            event_name = value or "message"
            saw_field = True
        elif field == "data":
            data_lines.append(value)
            saw_field = True
        # id/retry/unknown fields are ignored per SSE spec.

    flushed = _flush()
    if flushed is not None:
        yield flushed


def _should_wake(event_name: str, data_text: str) -> Tuple[bool, Optional[str], Any]:
    try:
        payload = json.loads(data_text)
    except ValueError:
        payload = None
    event_type = event_name
    data: Any = payload
    if isinstance(payload, dict):
        inner_type = payload.get("type")
        if isinstance(inner_type, str) and inner_type:
            event_type = inner_type
        if "data" in payload:
            data = payload["data"]
    if event_type in WAKE_EVENT_TYPES or event_type.startswith(("directive.", "task.", "message.")):
        return True, event_type, data
    return False, event_type, data


class PushListener:
    """Background SSE subscriber with interruptible exponential-backoff reconnect."""

    def __init__(
        self,
        api_url: str,
        agent_id: str,
        token: Optional[str],
        *,
        wake_event: threading.Event,
        stop_event: threading.Event,
        reconnect_max_seconds: float = 30.0,
        initial_backoff: float = 1.0,
        transport: Optional[httpx.BaseTransport] = None,
        on_wake_event: Any = None,
        sleeper: Any = None,
    ) -> None:
        self.api_url = (api_url or "").rstrip("/")
        self.agent_id = str(agent_id)
        self.token = token
        self.wake_event = wake_event
        self.stop_event = stop_event
        self.reconnect_max_seconds = max(0.1, float(reconnect_max_seconds))
        self.initial_backoff = max(0.01, float(initial_backoff))
        self.transport = transport
        self.on_wake_event = on_wake_event
        self._sleeper = sleeper
        self.log = logging.getLogger("fmc_agent.push")
        self._closed = threading.Event()
        self._client: Optional[httpx.Client] = None
        self._response: Any = None
        self._thread: Optional[threading.Thread] = None

    @property
    def thread(self) -> Optional[threading.Thread]:
        return self._thread

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._thread = threading.Thread(
            target=self._run, name="fmc-agent-push-sse", daemon=True
        )
        self._thread.start()

    def request_stop(self) -> None:
        """Signal shutdown and close active response/client without joining."""
        self._closed.set()
        response = self._response
        if response is not None:
            try:
                response.close()
            except Exception:  # noqa: BLE001 - closing response best-effort
                pass
        client = self._client
        if client is not None:
            try:
                client.close()
            except Exception:  # noqa: BLE001 - closing transport best-effort
                pass

    def stop(self, join_timeout: float = 2.0) -> None:
        self.request_stop()
        thread = self._thread
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=join_timeout)

    def _run(self) -> None:
        backoff = self.initial_backoff
        path = "/api/mc/agents/%s/events" % quote(self.agent_id, safe="")
        headers = {
            "Accept": "text/event-stream",
            "User-Agent": "fmc-agent/%s" % __version__,
        }
        if self.token:
            headers["Authorization"] = "Bearer %s" % self.token
        timeout = httpx.Timeout(connect=5.0, read=None, write=10.0, pool=10.0)
        client = httpx.Client(
            base_url=self.api_url, headers=headers, timeout=timeout, transport=self.transport
        )
        self._client = client
        try:
            while not self._closed.is_set() and not self.stop_event.is_set():
                got_event = False
                try:
                    with client.stream("GET", path) as response:
                        self._response = response
                        try:
                            if response.status_code != 200:
                                self.log.debug(
                                    "agent push stream returned HTTP %s", response.status_code
                                )
                            else:
                                for event_name, data_text in iter_sse_events(response.iter_lines()):
                                    if self._closed.is_set() or self.stop_event.is_set():
                                        return
                                    should_wake, resolved_type, data = _should_wake(event_name, data_text)
                                    got_event = True
                                    if should_wake:
                                        self.wake_event.set()
                                        if self.on_wake_event is not None:
                                            try:
                                                self.on_wake_event(resolved_type, data)
                                            except Exception:  # noqa: BLE001 - observer isolation
                                                pass
                        finally:
                            self._response = None
                except Exception as exc:  # noqa: BLE001 - never crash main loop
                    if self._closed.is_set() or self.stop_event.is_set():
                        break
                    self.log.debug(
                        "agent push stream disconnected (%s); reconnecting", type(exc).__name__
                    )
                if self._closed.is_set() or self.stop_event.is_set():
                    break
                # Back off after errors AND immediate disconnects (never hot-loop).
                # Only a sustained stream delivering data resets the backoff.
                if got_event:
                    backoff = self.initial_backoff
                if self._sleeper is not None:
                    if self._sleeper(backoff):
                        break
                elif self._closed.wait(backoff):
                    break
                backoff = min(self.reconnect_max_seconds, max(backoff * 2.0, self.initial_backoff))
        finally:
            try:
                client.close()
            except Exception:  # noqa: BLE001
                pass
