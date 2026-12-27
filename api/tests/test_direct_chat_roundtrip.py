"""End-to-end operator<->agent direct chat round-trip and live SSE push wake."""

from __future__ import annotations

import socket
import sys
import threading
import time
from pathlib import Path

import httpx
import uvicorn

from tests.helpers import auth, issue_token, setup_admin

AGENT_PKG = Path(__file__).resolve().parents[2] / "agent"
if str(AGENT_PKG) not in sys.path:
    sys.path.insert(0, str(AGENT_PKG))

from fmc_agent.client import MissionControlClient  # noqa: E402
from fmc_agent.config import build_config_from_dict  # noqa: E402
from fmc_agent.handlers import HandlerResult  # noqa: E402
from fmc_agent.runtime import AgentRuntime  # noqa: E402

from app import events  # noqa: E402
from app.main import create_app  # noqa: E402


class PrefixReplyHandler:
    """Deterministic handler that echoes inbound user messages with a prefix."""

    def __init__(self):
        self.seen = []

    def handle_message(self, message, config):
        self.seen.append(dict(message))
        return HandlerResult(text="Agent reply: " + message["body"])

    def handle_task(self, task, config):
        return HandlerResult(text="task handled")


def test_direct_chat_polling_roundtrip_order_and_visibility(client):
    admin = setup_admin(client)
    token = admin["token"]
    agent = create_agent_with_scopes(client, token)
    agent_token = issue_token(
        client,
        token,
        agent["id"],
        {"scopes": ["messages:read", "messages:write"]},
    )["token"]

    cfg = build_config_from_dict(
        {
            "api_url": "http://mc.test",
            "token": agent_token,
            "agent_id": agent["id"],
            "process_backlog": False,
            "push_enabled": False,
            "poll_interval": 1.0,
            "retries": 0,
        }
    )

    # Route MissionControlClient through TestClient transport for this polling test.
    from fmc_agent.runtime import AgentRuntime as RT

    class ClientAdapter(MissionControlClient):
        def __init__(self, test_client):
            super().__init__(api_url="http://testserver", token=agent_token)
            self._test_client = test_client

        def request_json(self, method, path, params=None, json_body=None):
            resp = self._test_client.request(
                method, path, params=params, json=json_body, headers=auth(agent_token)
            )
            if resp.status_code >= 400:
                from fmc_agent.client import ApiError

                detail = resp.json().get("detail", resp.text)
                raise ApiError(f"HTTP {resp.status_code}: {detail}", status=resp.status_code, detail=detail)
            return resp.json()

    handler = PrefixReplyHandler()
    rt = RT(cfg, client=ClientAdapter(client), handler=handler)

    # Prime cursor at current time before operator sends message (production behavior).
    assert rt.poll_messages() == 0
    from tests.helpers import post_message

    user_msg = post_message(client, token, "ping from operator", agent_id=agent["id"])
    handled = rt.poll_messages()
    assert handled == 1

    listed = client.get(
        f"/api/mc/messages?agent_id={agent['id']}", headers=auth(token)
    )
    assert listed.status_code == 200
    items = listed.json()["items"]
    # Filter thread view to our conversation bodies (setup created none with this body).
    ours = [m for m in items if m["body"] in ("ping from operator", "Agent reply: ping from operator")]
    assert [m["body"] for m in ours] == ["ping from operator", "Agent reply: ping from operator"]
    assert ours[0]["sender_type"] == "user" and ours[0]["id"] == user_msg["id"]
    assert ours[1]["sender_type"] == "agent"
    assert ours[1]["sender_id"] == agent["id"]
    assert ours[1]["agent_id"] == agent["id"]
    assert ours[0]["created_at"] <= ours[1]["created_at"]

    # message_visibility also lets the target agent read both messages itself.
    agent_view = client.get(
        f"/api/mc/messages?agent_id={agent['id']}", headers=auth(agent_token)
    )
    assert agent_view.status_code == 200
    agent_bodies = [m["body"] for m in agent_view.json()["items"] if m["body"] in (ours[0]["body"], ours[1]["body"])]
    assert agent_bodies == ["ping from operator", "Agent reply: ping from operator"]

    # Polling again does not duplicate replies (cursor + seen-id dedup).
    assert rt.poll_messages() == 0


def create_agent_with_scopes(client, token, name="Chat Agent"):
    from tests.helpers import create_agent

    return create_agent(
        client, token, name=name, scopes=["messages:read", "messages:write"]
    )


def test_live_uvicorn_sse_push_wakes_agent_for_direct_chat_roundtrip(client):
    # Use a free ephemeral loopback port (4181 reserved by contract; probe 4181 first).
    preferred = 4181
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("127.0.0.1", preferred))
            port = preferred
        except OSError:
            s.close()
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s2:
                s2.bind(("127.0.0.1", 0))
                port = s2.getsockname()[1]

    app = create_app()
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", access_log=False,
            timeout_graceful_shutdown=2,)
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    base_url = f"http://127.0.0.1:{port}"
    try:
        deadline = time.time() + 10.0
        while not server.started and time.time() < deadline:
            time.sleep(0.05)
        assert server.started, "uvicorn did not start"

        with httpx.Client(base_url=base_url, timeout=10.0) as http:
            r = http.post(
                "/api/auth/setup",
                json={"email": "admin@example.com", "password": "correct-horse-battery", "name": "Admin"},
            )
            assert r.status_code == 200, r.text
            op_token = r.json()["token"]
            op_headers = {"Authorization": f"Bearer {op_token}"}

            ra = http.post(
                "/api/mc/agents",
                json={
                    "name": "Live Push Agent",
                    "scopes": ["messages:read", "messages:write", "tasks:read", "tasks:write"],
                },
                headers=op_headers,
            )
            assert ra.status_code == 201, ra.text
            agent_id = ra.json()["id"]

            rt_resp = http.post(
                f"/api/mc/agents/{agent_id}/tokens",
                json={"scopes": ["messages:read", "messages:write", "tasks:read", "tasks:write"]},
                headers=op_headers,
            )
            assert rt_resp.status_code == 201, rt_resp.text
            agent_token = rt_resp.json()["token"]

        agent_cfg = build_config_from_dict(
            {
                "api_url": base_url,
                "token": agent_token,
                "agent_id": agent_id,
                "poll_interval": 30.0,  # long poll interval -> push must wake it
                "process_backlog": False,
                "push_enabled": True,
                "retries": 1,
                "request_timeout": 5.0,
            }
        )
        handler = PrefixReplyHandler()
        rt = AgentRuntime(agent_cfg, handler=handler)
        agent_thread = threading.Thread(target=rt.run, daemon=True)
        agent_thread.start()

        try:
            # Wait until the agent's SSE stream is connected and subscribed on the server.
            deadline = time.time() + 10.0
            while time.time() < deadline:
                with events.hub._lock:
                    subs = list(events.hub._subscribers.values())
                if any(s.kind == "agent" and s.agent_id == agent_id for s in subs) and handler_ready(rt):
                    break
                time.sleep(0.05)
            assert rt._cursor_initialized, "agent did not initialize in time"

            with httpx.Client(base_url=base_url, timeout=10.0) as http:
                t0 = time.monotonic()
                posted = http.post(
                    "/api/mc/messages",
                    json={"body": "live push hello", "agent_id": agent_id},
                    headers={"Authorization": f"Bearer {op_token}"},
                )
                assert posted.status_code == 201, posted.text

                reply_found = None
                while time.monotonic() - t0 < 12.0:
                    listed = http.get(
                        f"/api/mc/messages?agent_id={agent_id}&limit=100",
                        headers={"Authorization": f"Bearer {op_token}"},
                    ).json()["items"]
                    agent_msgs = [m for m in listed if m["sender_type"] == "agent" and m["body"] == "Agent reply: live push hello"]
                    if agent_msgs:
                        reply_found = agent_msgs[0]
                        break
                    time.sleep(0.1)
                elapsed = time.monotonic() - t0
                assert reply_found is not None, "agent never replied via push wake"
                assert elapsed < 12.0  # far below 30s poll_interval

                # Operator thread view returns user + agent messages in chronological order.
                ordered = [
                    m for m in listed
                    if m["body"] in ("live push hello", "Agent reply: live push hello")
                ]
                ordered.sort(key=lambda m: (m["created_at"], m["id"]))
                assert [m["sender_type"] for m in ordered] == ["user", "agent"]
                assert ordered[1]["sender_id"] == agent_id
                assert ordered[1]["agent_id"] == agent_id
        finally:
            rt.stop()
            agent_thread.join(timeout=5.0)
        assert not agent_thread.is_alive()
    finally:
        server.should_exit = True
        thread.join(timeout=10.0)
        if thread.is_alive():
            # Lingering SSE tasks on Linux CI can exceed graceful shutdown window; force exit teardown.
            server.force_exit = True
            thread.join(timeout=5.0)
    assert not thread.is_alive()


def handler_ready(rt) -> bool:
    return bool(rt._cursor_initialized)
