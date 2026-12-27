"""Tests for fire-and-forget outbound webhook push and safe failure logging."""

from __future__ import annotations

import json
import logging
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from app import push_webhook
from app.config import get_settings
from tests.helpers import auth, create_agent, post_message, setup_admin


class _ReceiverState:
    def __init__(self) -> None:
        self.received = []
        self.event = threading.Event()
        self.slow_seconds = 0.0


@pytest.fixture()
def local_webhook_server():
    state = _ReceiverState()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length)
            path = self.path.split("?", 1)[0]
            try:
                parsed = json.loads(raw.decode("utf-8"))
            except Exception:
                parsed = None
            state.received.append({"path": path, "json": parsed, "raw": raw.decode("utf-8", "replace")})
            if path.startswith("/slow") and state.slow_seconds:
                time.sleep(state.slow_seconds)
            state.event.set()
            status = 500 if path.startswith("/fail") else 200
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"{}")

        def log_message(self, fmt, *args):  # silence test output
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        yield base_url, state
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2.0)


def _dead_port_url() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    return f"http://127.0.0.1:{port}/webhook?api_key=supersecretvalue"


def test_webhook_delivers_message_and_directive_json_posts(client, local_webhook_server, monkeypatch):
    base_url, state = local_webhook_server
    monkeypatch.setenv("FMC_PUSH_WEBHOOK_URLS", f"{base_url}/hook")

    admin = setup_admin(client)
    token = admin["token"]
    agent = create_agent(client, token, name="Webhook agent")

    start = time.monotonic()
    msg = post_message(client, token, "webhook body payload", agent_id=agent["id"])
    assert time.monotonic() - start < 1.5

    deadline = time.time() + 3.0
    while len(state.received) < 1 and time.time() < deadline:
        time.sleep(0.02)
    assert len(state.received) == 1
    payload = state.received[0]["json"]
    assert set(payload.keys()) == {"type", "data"}
    assert payload["type"] == "message.created"
    assert payload["data"]["id"] == msg["id"]
    assert payload["data"]["body"] == "webhook body payload"
    assert isinstance(payload["data"]["created_at"], str)

    state.received.clear()
    state.event.clear()
    d = client.post(
        "/api/mc/directives", json={"agent_id": agent["id"], "body": "webhook order"}, headers=auth(token)
    )
    assert d.status_code == 201
    deadline = time.time() + 3.0
    while len(state.received) < 1 and time.time() < deadline:
        time.sleep(0.02)
    assert len(state.received) == 1
    dpayload = state.received[0]["json"]
    assert dpayload["type"] == "directive.created"
    assert dpayload["data"]["id"] == d.json()["id"]


def test_webhook_slow_and_down_receivers_never_delay_http_response(client, local_webhook_server, monkeypatch):
    base_url, state = local_webhook_server
    state.slow_seconds = 1.6
    monkeypatch.setenv("FMC_PUSH_WEBHOOK_URLS", f"{base_url}/slow,{_dead_port_url()}")

    admin = setup_admin(client)
    token = admin["token"]
    start = time.monotonic()
    msg = post_message(client, token, "non-blocking check")
    elapsed = time.monotonic() - start
    assert msg["body"] == "non-blocking check"
    assert elapsed < 0.8, f"HTTP response delayed by slow webhook: {elapsed:.3f}s"
    # Directives also stay non-blocking.
    agent = create_agent(client, token, name="Fast agent")
    t0 = time.monotonic()
    d = client.post("/api/mc/directives", json={"agent_id": agent["id"], "body": "go"}, headers=auth(token))
    assert d.status_code == 201
    assert time.monotonic() - t0 < 0.8


def test_webhook_failure_logs_do_not_leak_bodies_or_query_secrets(caplog):
    secret_body = "CONFIDENTIAL-BODY-XYZ"
    secret_query = "supersecretvalue"
    dead_url = _dead_port_url()  # connection refused immediately
    server_url = None

    # A 500 server + an unreachable URL both fail without raising or logging secrets.
    from http.server import HTTPServer

    class FailHandler(BaseHTTPRequestHandler):
        def do_POST(self):
            length = int(self.headers.get("Content-Length") or 0)
            self.rfile.read(length)
            self.send_response(500)
            self.end_headers()

        def log_message(self, *a):
            return

    srv = HTTPServer(("127.0.0.1", 0), FailHandler)
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    server_url = f"http://127.0.0.1:{srv.server_address[1]}/hook"
    try:
        with caplog.at_level(logging.DEBUG, logger="fmc.push_webhook"):
            ok = push_webhook.deliver_webhooks_sync(
                [dead_url, server_url],
                "message.created",
                {"body": secret_body},
                timeout=1.0,
            )
    finally:
        srv.shutdown()
        srv.server_close()
        th.join(timeout=2.0)

    assert ok == 0
    assert secret_body not in caplog.text
    assert secret_query not in caplog.text
    assert "delivery failed" in caplog.text


def test_webhook_unconfigured_does_not_schedule_threads():
    assert push_webhook.dispatch_webhook("message.created", {"body": "x"}, urls=[]) is None
