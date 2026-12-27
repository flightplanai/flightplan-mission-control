"""Tests for EventHub fan-out, SSE framing/auth/filtering and backpressure."""

from __future__ import annotations

import asyncio
import json
import threading
import time

from app import events
from tests.helpers import auth, create_agent, create_project, issue_token, post_message, setup_admin


def _read_event_frame(it, limit: int = 20) -> str:
    """Read the next non-comment SSE frame from a ``resp.iter_text()`` iterator."""
    for _ in range(limit):
        chunk = next(it)
        if chunk.startswith(":"):
            continue
        return chunk
    raise AssertionError("No event frame received within limit")


def test_event_hub_subscribe_publish_unsubscribe_and_full_queue_drop():
    hub = events.EventHub(maxsize=100)
    op = hub.subscribe("operator")
    a1 = hub.subscribe("agent", agent_id="a1")
    a2 = hub.subscribe("agent", agent_id="a2")

    assert hub.publish("message.created", {"agent_id": "a1", "sender_type": "user"}) == 2
    assert op.queue.qsize() == 1 and a1.queue.qsize() == 1 and a2.queue.qsize() == 0

    # Agent's own replies do not wake that agent, but do go to operator.
    assert hub.publish("message.created", {"agent_id": "a1", "sender_type": "agent"}) == 1
    # Fill a1's queue to maxsize=100 and prove publish never blocks/fails.
    for i in range(200):
        hub.publish("message.created", {"agent_id": "a1", "sender_type": "user", "n": i})
    assert a1.queue.qsize() == 100
    # Drain operator queue too; then only a1's full queue drops.
    while not op.queue.empty():
        op.queue.get_nowait()
    start = time.monotonic()
    delivered = hub.publish("message.created", {"agent_id": "a1", "sender_type": "user", "n": 999})
    assert time.monotonic() - start < 0.5
    assert delivered == 1  # operator queue accepted; full a1 queue dropped only for a1
    hub.unsubscribe(a1)
    hub.unsubscribe(op)
    assert hub.subscriber_count() == 1  # a2 still subscribed (got nothing so far)
    a2.queue.put_nowait({"type": "probe", "data": {}})
    assert hub.publish("directive.created", {"agent_id": "a1", "body": "x"}, agent_id="a1") == 0
    hub.unsubscribe(a2)
    assert hub.subscriber_count() == 0


def test_sse_event_generator_connected_ping_and_cleanup():
    sub = events.subscribe("operator")

    async def run():
        gen = events.sse_event_generator(sub, keepalive_seconds=0.05)
        first = await gen.__anext__()
        assert first == ": connected\n\n"
        # Timeout produces a keepalive ping frame.
        ping = await asyncio.wait_for(gen.__anext__(), timeout=2.0)
        assert ping == ": ping\n\n"
        # Publish from a non-event-loop thread -> delivered via asyncio.to_thread queue get.
        def _pub():
            events.hub.publish(
                "task.updated", {"id": "t1", "title": "T", "status": "queued", "agent_id": "a"}
            )

        threading.Timer(0.02, _pub).start()
        frame = ""
        for _ in range(10):
            frame = await asyncio.wait_for(gen.__anext__(), timeout=2.0)
            if frame.startswith("event: task.updated"):
                break
        assert frame.startswith("event: task.updated\n")
        assert frame.endswith("\n\n")
        payload = json.loads(frame.split("data: ", 1)[1])
        assert payload["type"] == "task.updated"
        assert payload["data"]["id"] == "t1"
        # Closing generator triggers finally-unsubscribe.
        await gen.aclose()

    asyncio.run(run())
    deadline = time.time() + 2.0
    while events.hub.subscriber_count() != 0 and time.time() < deadline:
        time.sleep(0.02)
    assert events.hub.subscriber_count() == 0


def test_operator_sse_endpoint_headers_framing_and_all_messages(client):
    admin = setup_admin(client)
    token = admin["token"]
    agent = create_agent(client, token, name="SSE Agent")
    raw = issue_token(
        client, token, agent["id"], {"scopes": ["messages:write", "messages:read"]}
    )["token"]

    # Unauthenticated -> 401; agent bearer token is not an operator session -> 403.
    assert client.get("/api/mc/events/stream").status_code == 401
    assert client.get("/api/mc/events/stream", headers=auth(raw)).status_code == 403

    with client.stream("GET", "/api/mc/events/stream", headers=auth(token)) as resp:
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        assert resp.headers["cache-control"] == "no-cache"
        assert resp.headers.get("x-accel-buffering") == "no"

        it = resp.iter_text()
        assert next(it) == ": connected\n\n"
        assert events.hub.subscriber_count() == 1

        # Operator-sent direct message -> on operator stream.
        user_msg = post_message(client, token, "operator hello", agent_id=agent["id"])
        frame1 = _read_event_frame(it)
        assert frame1.startswith("event: message.created\ndata: ")
        payload1 = json.loads(frame1.split("data: ", 1)[1])
        assert payload1["type"] == "message.created"
        data1 = payload1["data"]
        assert set(data1.keys()) == {
            "id", "project_id", "task_id", "agent_id", "sender_type", "sender_id", "body", "created_at"
        }
        assert data1["id"] == user_msg["id"]
        assert data1["sender_type"] == "user"
        assert isinstance(data1["created_at"], str)

        # Agent reply -> ALSO on operator stream.
        reply_resp = client.post(
            "/api/mc/messages",
            json={"body": "agent answer", "agent_id": agent["id"]},
            headers=auth(raw),
        )
        assert reply_resp.status_code == 201
        payload2 = json.loads(_read_event_frame(it).split("data: ", 1)[1])
        assert payload2["data"]["id"] == reply_resp.json()["id"]
        assert payload2["data"]["sender_type"] == "agent"

        # Directive create -> directive.created with full DirectiveOut payload.
        d = client.post(
            "/api/mc/directives", json={"agent_id": agent["id"], "body": "do x"}, headers=auth(token)
        ).json()
        f3 = _read_event_frame(it)
        assert f3.startswith("event: directive.created\n")
        p3 = json.loads(f3.split("data: ", 1)[1])
        assert p3["type"] == "directive.created"
        assert p3["data"]["id"] == d["id"]
        assert p3["data"]["status"] == "pending"

        # Task create + status update -> task.updated with exact compact shape.
        proj = create_project(client, token, name="SSE Tasks")
        task = client.post(
            "/api/mc/tasks",
            json={"project_id": proj["id"], "title": "Task T", "assignee_agent_id": agent["id"]},
            headers=auth(token),
        ).json()
        upd = client.patch(
            f"/api/mc/tasks/{task['id']}", json={"status": "in_progress"}, headers=auth(token)
        )
        assert upd.status_code == 200
        task_frames = []
        for _ in range(2):
            f = _read_event_frame(it)
            if f.startswith("event: task.updated"):
                task_frames.append(json.loads(f.split("data: ", 1)[1])["data"])
        assert len(task_frames) == 2
        statuses = {t["status"] for t in task_frames if t["id"] == task["id"]}
        assert "queued" in statuses and "in_progress" in statuses
        assert all(
            set(t.keys()) == {"id", "title", "status", "agent_id"} for t in task_frames
        )

    # Unsubscribed cleanly after client disconnects.
    deadline = time.time() + 2.0
    while events.hub.subscriber_count() != 0 and time.time() < deadline:
        time.sleep(0.02)
    assert events.hub.subscriber_count() == 0


def test_agent_sse_endpoint_auth_cross_agent_403_and_event_filtering(client):
    admin = setup_admin(client)
    token = admin["token"]
    a1 = create_agent(client, token, name="Target")
    a2 = create_agent(client, token, name="Other")
    raw1 = issue_token(client, token, a1["id"], {"scopes": ["messages:read", "messages:write"]})["token"]
    raw2 = issue_token(client, token, a2["id"], {"scopes": []})["token"]

    assert client.get(f"/api/mc/agents/{a1['id']}/events").status_code == 401
    assert client.get(f"/api/mc/agents/{a1['id']}/events", headers=auth(raw2)).status_code == 403

    proj = create_project(client, token, name="A1 Project", agent_ids=[a1["id"]])
    with client.stream("GET", f"/api/mc/agents/{a1['id']}/events", headers=auth(raw1)) as resp:
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        it = resp.iter_text()
        assert next(it) == ": connected\n\n"

        # 1. Operator direct message targeting a1 -> delivered on wire.
        dm = post_message(client, token, "direct hello a1", agent_id=a1["id"])
        wire = json.loads(_read_event_frame(it).split("data: ", 1)[1])
        assert wire["type"] == "message.created"
        assert wire["data"]["id"] == dm["id"]

        # Subscribe cleanly via hub (same filter logic) to check non-delivery
        # of own replies, other-agent messages, broadcasts and other tasks.
        sub = events.subscribe("agent", agent_id=a1["id"])
        try:
            # Agent's own reply (agent_id == a1, sender_type == agent) -> NOT delivered.
            own_reply = post_message(client, raw1, "my own reply", agent_id=a1["id"])
            # Message targeting a different agent -> NOT delivered.
            post_message(client, token, "for someone else", agent_id=a2["id"])
            # Project broadcast (agent_id None) -> NOT delivered per SSE contract.
            post_message(client, token, "project broadcast", project_id=proj["id"])

            # directive.created targeted at a1 -> delivered; a2 -> NOT delivered.
            d_own = client.post(
                "/api/mc/directives", json={"agent_id": a1["id"], "body": "order a1"}, headers=auth(token)
            ).json()
            client.post(
                "/api/mc/directives", json={"agent_id": a2["id"], "body": "order a2"}, headers=auth(token)
            )

            # task.updated with agent_id == a1 -> delivered; task for a2 -> NOT delivered.
            task_a1 = client.post(
                "/api/mc/tasks",
                json={
                    "project_id": proj["id"],
                    "title": "task a1",
                    "assignee_agent_id": a1["id"],
                },
                headers=auth(token),
            ).json()
            client.patch(
                f"/api/mc/tasks/{task_a1['id']}", json={"status": "in_progress"}, headers=auth(token)
            )

            drained = []
            while sub.queue.qsize():
                drained.append(sub.queue.get_nowait())
            types = [item["type"] for item in drained]
            assert types.count("message.created") == 0, drained
            assert "directive.created" in types
            assert [i["data"]["id"] for i in drained if i["type"] == "directive.created"] == [d_own["id"]]
            assert "task.updated" in types
            assert all(i["data"]["agent_id"] == a1["id"] for i in drained if i["type"] == "task.updated")
            _ = own_reply
        finally:
            events.unsubscribe(sub)

    # Operator session may also subscribe to an agent stream.
    with client.stream("GET", f"/api/mc/agents/{a2['id']}/events", headers=auth(token)) as resp2:
        assert resp2.status_code == 200
        assert next(resp2.iter_text()) == ": connected\n\n"

    # After TestClient closes the stream channel, publishing wakes the generator
    # to write -> closed transport raises -> finally unsubscribes cleanly.
    post_message(client, token, "wake closed stream to observe disconnect", agent_id=a2["id"])
    deadline = time.time() + 2.0
    while events.hub.subscriber_count() != 0 and time.time() < deadline:
        time.sleep(0.02)
    assert events.hub.subscriber_count() == 0


def test_sse_generator_unsubscribes_on_task_cancellation():
    async def run():
        sub = events.subscribe("operator")
        gen = events.sse_event_generator(sub)
        assert await gen.__anext__() == ": connected\n\n"
        task = asyncio.create_task(gen.__anext__())
        await asyncio.sleep(0.05)
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        await gen.aclose()
        assert events.hub.subscriber_count() == 0

    asyncio.run(run())


def test_publish_full_queue_does_not_fail_http_message_post(client):
    admin = setup_admin(client)
    token = admin["token"]
    sub = events.subscribe("operator")
    try:
        for i in range(100):
            sub.queue.put_nowait({"type": "noop", "data": {"n": i}})
        start = time.monotonic()
        msg = post_message(client, token, "still fast with full subscriber queue")
        elapsed = time.monotonic() - start
        assert msg["body"] == "still fast with full subscriber queue"
        assert elapsed < 2.0
        assert sub.queue.qsize() == 100
    finally:
        events.unsubscribe(sub)
