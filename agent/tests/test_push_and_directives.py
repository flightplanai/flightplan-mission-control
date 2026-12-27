"""Tests for agent push SSE listener, poll+push loop and directive execution."""

from __future__ import annotations

import json
import queue
import threading
import time
from typing import Optional
from urllib.parse import parse_qs, urlparse

import httpx
from fake_mc import FakeMC

from fmc_agent.client import MissionControlClient
from fmc_agent.config import HandlerConfig, build_config_from_dict, _apply_env
from fmc_agent.handlers import HandlerError, HandlerResult
from fmc_agent.push import PushListener, iter_sse_events
from fmc_agent.runtime import AgentRuntime


# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

def test_push_config_defaults_and_env_parsing():
    base = {"api_url": "http://mc.test", "token": "tok"}
    default_cfg = build_config_from_dict(base)
    assert default_cfg.push_enabled is True
    assert default_cfg.push_reconnect_max_seconds == 30.0
    assert default_cfg.redacted()["push_enabled"] is True

    for raw_false in ("0", "false", "no", "off", "False"):
        merged = _apply_env(base, {"FMC_AGENT_PUSH_ENABLED": raw_false})
        assert build_config_from_dict(merged).push_enabled is False, raw_false
    for raw_true in ("1", "true", "yes", "on"):
        merged = _apply_env(base, {"FMC_AGENT_PUSH_ENABLED": raw_true})
        assert build_config_from_dict(merged).push_enabled is True, raw_true

    merged = _apply_env(base, {"FMC_AGENT_PUSH_RECONNECT_MAX_SECONDS": "12.5"})
    cfg = build_config_from_dict(merged)
    assert cfg.push_reconnect_max_seconds == 12.5
    assert cfg.redacted()["push_reconnect_max_seconds"] == 12.5


# ---------------------------------------------------------------------------
# SSE parsing
# ---------------------------------------------------------------------------

def test_iter_sse_events_handles_multiline_comments_and_defaults():
    lines = [
        ": connected",
        "",
        ": ping",
        "",
        "event: directive.created",
        'data: {"type": "directive.created",',
        'data:  "data": {"id": "d1"}}',
        "",
        'data: {"type": "message.created", "data": {"id": "m1"}}',
        "",
        "id: 123",
        "event: task.updated",
        "data: {not-json}",
        "",
    ]
    events = list(iter_sse_events(lines))
    assert len(events) == 3
    assert events[0][0] == "directive.created"
    parsed = json.loads(events[0][1])
    assert parsed["data"]["id"] == "d1"
    assert events[1][0] == "message"  # default event name when omitted
    assert events[2] == ("task.updated", "{not-json}")


# ---------------------------------------------------------------------------
# PushListener unit behavior
# ---------------------------------------------------------------------------

def test_push_listener_wakes_on_expected_events_with_bearer_and_accept_headers():
    wake = threading.Event()
    stop = threading.Event()
    seen = []
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(dict(request.headers))
        body = (
            ": connected\n\n"
            'event: directive.created\ndata: {"type":"directive.created","data":{"id":"d1"}}\n\n'
            'data: {"type":"message.created","data":{"id":"m1"}}\n\n'
            'event: task.updated\ndata: {"type":"task.updated","data":{"id":"t1"}}\n\n'
        )
        # First connection yields SSE then closes -> reconnect loop; second returns 500 until stopped.
        return httpx.Response(200, content=body.encode())

    transport = httpx.MockTransport(handler)
    listener = PushListener(
        "http://mc.test",
        "agent-1",
        "fmc_secret_token",
        wake_event=wake,
        stop_event=stop,
        transport=transport,
        initial_backoff=0.05,
        reconnect_max_seconds=0.2,
        on_wake_event=lambda etype, data: seen.append(etype),
    )
    try:
        listener.start()
        assert wake.wait(timeout=3.0) is True
        deadline = time.time() + 2.0
        while len(seen) < 3 and time.time() < deadline:
            time.sleep(0.01)
        assert seen[:3] == ["directive.created", "message.created", "task.updated"]
    finally:
        stop.set()
        listener.stop()

    assert calls
    assert calls[0]["authorization"] == "Bearer fmc_secret_token"
    assert calls[0]["accept"] == "text/event-stream"
    assert not listener.thread.is_alive()


def test_push_listener_backoff_progression_and_cap():
    delays = []
    status_calls = []
    stop = threading.Event()

    def handler(request: httpx.Request) -> httpx.Response:
        status_calls.append(str(request.url))
        return httpx.Response(503, json={"detail": "unavailable"})

    def fake_sleep(seconds):
        delays.append(seconds)
        if len(delays) >= 5:
            stop.set()
            return True
        return False

    listener = PushListener(
        "http://mc.test",
        "agent-1",
        "tok",
        wake_event=threading.Event(),
        stop_event=stop,
        reconnect_max_seconds=4.0,
        initial_backoff=1.0,
        transport=httpx.MockTransport(handler),
        sleeper=fake_sleep,
    )
    listener._run()  # run synchronously with deterministic fake sleeper

    assert delays == [1.0, 2.0, 4.0, 4.0, 4.0]  # 1 -> 2 -> 4 capped at 4
    assert len(status_calls) >= 5
    assert "/api/mc/agents/agent-1/events" in status_calls[0]


def test_push_listener_survives_transport_exceptions():
    wake = threading.Event()
    stop = threading.Event()
    attempts = []

    def handler(request: httpx.Request) -> httpx.Response:
        attempts.append(1)
        if len(attempts) < 3:
            raise httpx.ConnectError("connection refused", request=request)
        return httpx.Response(
            200,
            content=b'data: {"type":"task.updated","data":{"id":"t9"}}\n\n',
        )

    listener = PushListener(
        "http://mc.test",
        "agent-1",
        "tok",
        wake_event=wake,
        stop_event=stop,
        transport=httpx.MockTransport(handler),
        initial_backoff=0.01,
        reconnect_max_seconds=0.05,
    )
    try:
        listener.start()
        assert wake.wait(timeout=3.0)
    finally:
        stop.set()
        listener.stop()
    assert len(attempts) >= 3
    assert not listener.thread.is_alive()


# ---------------------------------------------------------------------------
# Directives in AgentRuntime
# ---------------------------------------------------------------------------

class DirectiveFake(FakeMC):
    def __init__(self):
        super().__init__()
        self.directives = []
        self.ack_calls = []
        self.complete_calls = []
        self.complete_fails = False

    def add_directive(self, body, did=None, status="pending", agent_id=None):
        d = {
            "id": did or self._next_id("dir"),
            "agent_id": agent_id or self.agent_id,
            "project_id": None,
            "body": body,
            "status": status,
            "created_by": "op@example.com",
            "created_at": "2026-12-24T00:00:00.000001Z",
            "acknowledged_at": None,
            "completed_at": None,
            "result": None,
        }
        self.directives.append(d)
        return d

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = urlparse(str(request.url)).path
        method = request.method
        if path == "/api/mc/directives" and method == "GET":
            qs = parse_qs(urlparse(str(request.url)).query)
            st = qs.get("status", [None])[0]
            items = [d for d in self.directives if (st is None or d["status"] == st)]
            return self._json(200, {"items": items, "total": len(items)})
        if path.startswith("/api/mc/directives/") and method == "POST":
            parts = path.strip("/").split("/")
            did, action = parts[3], parts[4]
            body = json.loads(request.content.decode() or "{}") if request.content else {}
            target = next((d for d in self.directives if d["id"] == did), None)
            if target is None:
                return self._json(404, {"detail": "Directive not found"})
            if action == "ack":
                self.ack_calls.append(did)
                if target["status"] == "pending":
                    target["status"] = "acknowledged"
                return self._json(200, target)
            if action == "complete":
                self.complete_calls.append((did, body.get("result", "")))
                if self.complete_fails:
                    return self._json(500, {"detail": "transient complete failure"})
                target["status"] = "completed"
                target["result"] = body.get("result", "")
                return self._json(200, target)
        return super().handler(request)


class CaptureHandler:
    def __init__(self, error=None, result_text="done ok"):
        self.error = error
        self.result_text = result_text
        self.messages = []

    def handle_message(self, message, config):
        self.messages.append(message)
        if self.error is not None:
            raise self.error
        return HandlerResult(text=self.result_text)

    def handle_task(self, task, config):
        return HandlerResult(text="task ok")


def _runtime_for(fake, config, handler):
    client = MissionControlClient(
        api_url=config.api_url,
        token=config.token,
        timeout=config.request_timeout,
        get_retries=0,
        retry_backoff=0.01,
        transport=fake.transport(),
        sleep=lambda s: None,
    )
    return AgentRuntime(config, client=client, handler=handler)


def test_runtime_directives_ack_run_complete_and_never_repeat(make_config):
    fake = DirectiveFake()
    # A pre-acknowledged directive (e.g. before restart) is also resumed.
    fake.add_directive("ack me later", did="d-ack", status="acknowledged")
    fake.add_directive("brand new order", did="d-new", status="pending")
    # A directive belonging to someone else in a buggy response must be ignored.
    fake.add_directive("foreign", did="d-foreign", agent_id="other-agent")

    handler = CaptureHandler(result_text="completed fine")
    cfg = make_config(handler=HandlerConfig(type="noop"))
    rt = _runtime_for(fake, cfg, handler)

    result1 = rt.run_once()
    assert result1.directives_handled == 2
    assert fake.ack_calls == ["d-new"]  # only pending needed ack; acked resumed directly
    assert len(fake.complete_calls) == 2
    by_id = dict(fake.complete_calls)
    assert by_id["d-new"] == "completed fine"
    assert by_id["d-ack"] == "completed fine"
    prompts = {m["directive_id"]: m["body"] for m in handler.messages}
    assert prompts["d-new"] == "[DIRECTIVE] brand new order"
    assert prompts["d-ack"] == "[DIRECTIVE] ack me later"
    assert all(m["agent_id"] == "agent-1" for m in handler.messages)
    assert all(d["status"] == "completed" for d in fake.directives if d["agent_id"] == "agent-1")

    # Second cycle sees completed directives -> nothing runs again.
    result2 = rt.run_once()
    assert result2.directives_handled == 0
    assert len(fake.complete_calls) == 2
    assert len(handler.messages) == 2

    # Even if a buggy server keeps returning an already-attempted directive as
    # pending/acknowledged and /complete 500s, runtime never re-executes forever.
    stuck = fake.add_directive("stuck completion", did="d-stuck", status="pending")
    fake.complete_fails = True
    r_a = rt.run_once()
    assert r_a.directives_handled == 0  # completion post failed -> counted False
    attempts_after_first = len(fake.complete_calls)
    r_b = rt.run_once()
    assert r_b.directives_handled == 0
    assert len(fake.complete_calls) == attempts_after_first  # not retried endlessly
    _ = stuck


def test_runtime_directive_handler_error_completes_with_scrubbed_error(make_config):
    fake = DirectiveFake()
    fake.add_directive("explode", did="d-err")
    token = cfg_token = "fmc_test_token_1234"
    handler = CaptureHandler(error=HandlerError("model unavailable token=%s" % cfg_token))
    cfg = make_config(handler=HandlerConfig(type="noop"))
    rt = _runtime_for(fake, cfg, handler)

    r1 = rt.run_once()
    assert r1.directives_handled == 1  # completed with error result
    did, result_text = fake.complete_calls[0]
    assert did == "d-err"
    assert result_text.startswith("error: ")
    assert token not in result_text  # token scrubbed from error result
    assert "***" in result_text

    # Acked + error-completed -> never retried on subsequent cycles.
    rt.run_once()
    assert len(fake.complete_calls) == 1


def test_runtime_directives_unsupported_on_legacy_server_is_noop(make_config):
    fake = FakeMC()  # returns 404 for /api/mc/directives
    handler = CaptureHandler()
    cfg = make_config()
    rt = _runtime_for(fake, cfg, handler)
    assert rt.poll_directives() == 0
    assert handler.messages == []


# ---------------------------------------------------------------------------
# Push wake + polling fallback in the main loop
# ---------------------------------------------------------------------------

class OpenSSEStream(httpx.SyncByteStream):
    def __init__(self):
        self.q: "queue.Queue[Optional[bytes]]" = queue.Queue()
        self.q.put(b": connected\n\n")
        self.closed = False

    def __iter__(self):
        while True:
            item = self.q.get()
            if item is None:
                return
            yield item

    def push_event(self, event_type: str):
        payload = json.dumps({"type": event_type, "data": {}})
        self.q.put(f"event: {event_type}\ndata: {payload}\n\n".encode())

    def close(self):
        self.closed = True
        self.q.put(None)


def test_runtime_push_event_wakes_loop_immediately_before_poll_interval(make_config):
    fake = FakeMC()
    stream = OpenSSEStream()
    push_requests = []

    def sse_handler(request: httpx.Request) -> httpx.Response:
        push_requests.append(str(request.url))
        return httpx.Response(200, stream=stream)

    cfg = make_config(poll_interval=30.0, push_enabled=True)
    client = MissionControlClient(
        api_url=cfg.api_url,
        token=cfg.token,
        transport=fake.transport(),
        sleep=lambda s: None,
    )
    rt = AgentRuntime(cfg, client=client, push_transport=httpx.MockTransport(sse_handler))

    main_thread = threading.Thread(target=rt.run, daemon=True)
    main_thread.start()
    try:
        deadline = time.time() + 3.0
        while (fake.heartbeat_calls < 1 or rt._push_listener is None) and time.time() < deadline:
            time.sleep(0.01)
        assert fake.heartbeat_calls >= 1
        # Give listener a moment to issue its SSE GET request.
        deadline = time.time() + 2.0
        while not push_requests and time.time() < deadline:
            time.sleep(0.01)
        assert push_requests and "/api/mc/agents/agent-1/events" in push_requests[0]

        start = time.monotonic()
        stream.push_event("message.created")
        while fake.heartbeat_calls < 2 and time.monotonic() - start < 3.0:
            time.sleep(0.01)
        elapsed = time.monotonic() - start
        assert fake.heartbeat_calls >= 2
        assert elapsed < 3.0  # woken by push, not the 30s poll_interval
    finally:
        listener_ref = rt._push_listener
        t0 = time.monotonic()
        rt.stop()
        main_thread.join(timeout=3.0)
    assert not main_thread.is_alive()
    assert time.monotonic() - t0 < 3.0
    if listener_ref is not None and listener_ref.thread is not None:
        assert not listener_ref.thread.is_alive()


def test_runtime_polling_continues_on_poll_interval_when_sse_down(make_config):
    fake = FakeMC()
    push_calls = []

    def down_handler(request: httpx.Request) -> httpx.Response:
        push_calls.append(1)
        return httpx.Response(503, json={"detail": "push down"})

    cfg = make_config(poll_interval=0.1, push_enabled=True, push_reconnect_max_seconds=1.0)
    client = MissionControlClient(
        api_url=cfg.api_url,
        token=cfg.token,
        transport=fake.transport(),
        sleep=lambda s: None,
    )
    rt = AgentRuntime(cfg, client=client, push_transport=httpx.MockTransport(down_handler))
    main_thread = threading.Thread(target=rt.run, daemon=True)
    main_thread.start()
    try:
        time.sleep(0.65)
        assert fake.heartbeat_calls >= 3  # poll ticks continue with SSE failing
        assert len(push_calls) >= 1
    finally:
        rt.stop()
        main_thread.join(timeout=3.0)
    assert not main_thread.is_alive()


def test_runtime_push_disabled_opens_no_sse_connections(make_config):
    fake = FakeMC()
    push_calls = []

    def never(request: httpx.Request) -> httpx.Response:
        push_calls.append(1)
        return httpx.Response(200, content=b"")

    cfg = make_config(poll_interval=0.05, push_enabled=False)
    client = MissionControlClient(
        api_url=cfg.api_url,
        token=cfg.token,
        transport=fake.transport(),
        sleep=lambda s: None,
    )
    rt = AgentRuntime(cfg, client=client, push_transport=httpx.MockTransport(never))
    main_thread = threading.Thread(target=rt.run, daemon=True)
    main_thread.start()
    try:
        time.sleep(0.25)
        assert fake.heartbeat_calls >= 2
        assert push_calls == []
    finally:
        rt.stop()
        main_thread.join(timeout=3.0)
