"""Tests for chat messages, task comments, filters and agent message auth."""

from __future__ import annotations

import uuid

from tests.helpers import (
    auth,
    create_agent,
    create_project,
    create_task,
    issue_token,
    post_message,
    setup_admin,
)

CONTRACT_MESSAGE_KEYS = {"id", "project_id", "task_id", "agent_id", "sender_type", "sender_id", "body", "created_at"}


def test_project_chat_send_list_and_filters(client):
    admin = setup_admin(client)
    token = admin["token"]
    admin_id = admin["user"]["id"]
    project = create_project(client, token, name="Chat")
    other = create_project(client, token, name="Other")

    first = post_message(client, token, "first message", project_id=project["id"])
    assert set(first.keys()) == CONTRACT_MESSAGE_KEYS
    assert first["project_id"] == project["id"]
    assert first["task_id"] is None
    assert first["sender_type"] == "user"
    assert first["sender_id"] == admin_id
    assert first["body"] == "first message"
    assert uuid.UUID(first["id"])

    second = post_message(client, token, "second message", project_id=project["id"])
    post_message(client, token, "unrelated", project_id=other["id"])

    listed = client.get(f"/api/mc/messages?project_id={project['id']}", headers=auth(token))
    assert listed.status_code == 200
    body = listed.json()
    assert body["total"] == 2
    assert [item["id"] for item in body["items"]] == [first["id"], second["id"]]

    # `after` accepts a message id.
    after_id = client.get(
        f"/api/mc/messages?project_id={project['id']}&after={first['id']}", headers=auth(token)
    ).json()
    assert after_id["total"] == 1
    assert after_id["items"][0]["id"] == second["id"]

    # `after` accepts an ISO-8601 timestamp.
    after_ts = client.get(
        f"/api/mc/messages?project_id={project['id']}&after={first['created_at']}", headers=auth(token)
    ).json()
    assert after_ts["total"] == 1
    assert after_ts["items"][0]["id"] == second["id"]

    limited = client.get(f"/api/mc/messages?project_id={project['id']}&limit=1", headers=auth(token)).json()
    assert limited["total"] == 2
    assert len(limited["items"]) == 1
    assert limited["items"][0]["id"] == first["id"]

    bad_after = client.get("/api/mc/messages?after=not-a-time", headers=auth(token))
    assert bad_after.status_code == 400
    assert "after" in bad_after.json()["detail"]

    empty = client.post("/api/mc/messages", json={"body": "   "}, headers=auth(token))
    assert empty.status_code == 422
    assert isinstance(empty.json()["detail"], str)

    unknown_project = client.post(
        "/api/mc/messages", json={"body": "hi", "project_id": "missing"}, headers=auth(token)
    )
    assert unknown_project.status_code == 404


def test_agent_messages_and_agent_filter(client):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token, name="Chat")
    agent = create_agent(client, token, name="Scout", project_ids=[project["id"]])
    other_agent = create_agent(client, token, name="Other", project_ids=[project["id"]])
    raw = issue_token(client, token, agent["id"], {"scopes": ["messages:read", "messages:write"]})["token"]

    # User sends an agent-targeted message.
    targeted = post_message(client, token, "question for scout", project_id=project["id"], agent_id=agent["id"])
    assert targeted["sender_type"] == "user"
    assert targeted["sender_id"] == admin["user"]["id"]

    # Agent broadcasts to the project; sender and optional recipient are distinct.
    reply = client.post(
        "/api/mc/messages",
        json={"project_id": project["id"], "body": "agent reply"},
        headers=auth(raw),
    )
    assert reply.status_code == 201
    reply_body = reply.json()
    assert reply_body["sender_type"] == "agent"
    assert reply_body["sender_id"] == agent["id"]

    # Another agent's message is unrelated.
    other_raw = issue_token(client, token, other_agent["id"], {"scopes": ["messages:write"]})["token"]
    client.post("/api/mc/messages", json={"project_id": project["id"], "body": "other"}, headers=auth(other_raw))

    filtered = client.get(
        f"/api/mc/messages?project_id={project['id']}&agent_id={agent['id']}", headers=auth(token)
    ).json()
    assert filtered["total"] == 2
    assert {item["id"] for item in filtered["items"]} == {targeted["id"], reply_body["id"]}

    # Shared-project agents may direct a message without changing its sender.
    directed = client.post(
        "/api/mc/messages",
        json={"project_id": project["id"], "body": "direct", "agent_id": other_agent["id"]},
        headers=auth(raw),
    )
    assert directed.status_code == 201
    assert directed.json()["sender_id"] == agent["id"]
    assert directed.json()["agent_id"] == other_agent["id"]

    # A message posted by an agent shows up as unread on the overview.
    overview = client.get("/api/mc/overview", headers=auth(token)).json()
    assert overview["unread_messages"] >= 2


def test_task_messages(client):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token, name="Tasks")
    task = create_task(client, token, project["id"], title="Investigate")
    agent = create_agent(client, token, name="Scout", project_ids=[project["id"]])
    raw = issue_token(client, token, agent["id"], {"scopes": ["messages:read", "messages:write"]})["token"]

    user_msg = client.post(
        f"/api/mc/tasks/{task['id']}/messages",
        json={"body": "Please check the logs"},
        headers=auth(token),
    )
    assert user_msg.status_code == 201
    assert user_msg.json()["task_id"] == task["id"]
    assert user_msg.json()["project_id"] == project["id"]
    assert user_msg.json()["sender_type"] == "user"

    agent_msg = client.post(
        f"/api/mc/tasks/{task['id']}/messages",
        json={"body": "Working on it"},
        headers=auth(raw),
    )
    assert agent_msg.status_code == 201
    assert agent_msg.json()["sender_type"] == "agent"
    assert agent_msg.json()["sender_id"] == agent["id"]

    listed = client.get(f"/api/mc/tasks/{task['id']}/messages", headers=auth(token)).json()
    assert listed["total"] == 2
    assert [item["id"] for item in listed["items"]] == [user_msg.json()["id"], agent_msg.json()["id"]]

    # Filtering the global feed by task works too.
    by_task = client.get(f"/api/mc/messages?task_id={task['id']}", headers=auth(token)).json()
    assert by_task["total"] == 2

    mismatch = client.post(
        f"/api/mc/tasks/{task['id']}/messages",
        json={"body": "hi", "project_id": "some-other-project"},
        headers=auth(token),
    )
    assert mismatch.status_code == 400
    assert "does not match" in mismatch.json()["detail"]

    assert client.post("/api/mc/tasks/missing/messages", json={"body": "hi"}, headers=auth(token)).status_code == 404
    assert client.get("/api/mc/tasks/missing/messages", headers=auth(token)).status_code == 404


def test_agent_can_poll_tasks_and_update_results(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    agent = create_agent(client, token, name="Worker")
    raw = issue_token(client, token, agent["id"], {"scopes": ["tasks:read", "tasks:write"]})["token"]
    task = create_task(client, token, project["id"], title="Job", assignee_agent_id=agent["id"])

    listed = client.get(f"/api/mc/tasks?assignee_agent_id={agent['id']}", headers=auth(raw)).json()
    assert listed["total"] == 1
    assert listed["items"][0]["id"] == task["id"]

    started = client.patch(f"/api/mc/tasks/{task['id']}", json={"status": "in_progress"}, headers=auth(raw))
    assert started.status_code == 200
    assert started.json()["status"] == "in_progress"

    done = client.patch(
        f"/api/mc/tasks/{task['id']}",
        json={"status": "done", "result": "Completed successfully"},
        headers=auth(raw),
    )
    assert done.status_code == 200
    assert done.json()["result"] == "Completed successfully"

    # Agent tokens cannot create/delete tasks directly via REST (MCP create_task is allowed).
    assert (
        client.post("/api/mc/tasks", json={"project_id": project["id"], "title": "x"}, headers=auth(raw)).status_code
        == 401
    )
    assert client.delete(f"/api/mc/tasks/{task['id']}", headers=auth(raw)).status_code == 401
