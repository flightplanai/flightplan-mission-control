"""Tests for projects and tasks CRUD, linking, cascades and role checks."""

from __future__ import annotations

from tests.helpers import (
    auth,
    create_agent,
    create_approval,
    create_member,
    create_project,
    create_task,
    post_message,
    setup_admin,
)


def test_project_crud(client):
    admin = setup_admin(client)
    token = admin["token"]

    created = client.post(
        "/api/mc/projects",
        json={"name": "Apollo Launch", "description": "First mission"},
        headers=auth(token),
    )
    assert created.status_code == 201
    project = created.json()
    assert project["name"] == "Apollo Launch"
    assert project["slug"] == "apollo-launch"
    assert project["description"] == "First mission"
    assert project["status"] == "active"
    assert project["agent_ids"] == []
    assert project["created_at"].endswith("+00:00") or project["created_at"].endswith("Z")
    assert project["updated_at"]

    listed = client.get("/api/mc/projects", headers=auth(token)).json()
    assert listed["total"] == 1
    assert [item["id"] for item in listed["items"]] == [project["id"]]

    fetched = client.get(f"/api/mc/projects/{project['id']}", headers=auth(token))
    assert fetched.status_code == 200
    assert fetched.json() == project

    patched = client.patch(
        f"/api/mc/projects/{project['id']}",
        json={"name": "Apollo 11", "description": "Lunar landing", "status": "archived", "slug": "apollo-11"},
        headers=auth(token),
    )
    assert patched.status_code == 200
    updated = patched.json()
    assert updated["name"] == "Apollo 11"
    assert updated["slug"] == "apollo-11"
    assert updated["description"] == "Lunar landing"
    assert updated["status"] == "archived"

    duplicate = client.post(
        "/api/mc/projects", json={"name": "Other", "slug": "apollo-11"}, headers=auth(token)
    )
    assert duplicate.status_code == 409
    assert "slug" in duplicate.json()["detail"].lower()

    deleted = client.delete(f"/api/mc/projects/{project['id']}", headers=auth(token))
    assert deleted.status_code == 204
    assert client.get(f"/api/mc/projects/{project['id']}", headers=auth(token)).status_code == 404
    assert client.get("/api/mc/projects", headers=auth(token)).json() == {"items": [], "total": 0}

    missing = client.patch("/api/mc/projects/nope", json={"name": "x"}, headers=auth(token))
    assert missing.status_code == 404
    assert missing.json() == {"detail": "Project not found"}


def test_project_slug_generation_avoids_collisions(client):
    token = setup_admin(client)["token"]
    first = create_project(client, token, name="Apollo")
    second = create_project(client, token, name="Apollo")
    third = create_project(client, token, name="  Apollo!!  ")
    assert first["slug"] == "apollo"
    assert second["slug"] == "apollo-2"
    assert third["slug"] == "apollo-3"


def test_project_agent_linking(client):
    token = setup_admin(client)["token"]
    agent = create_agent(client, token, name="Scout")
    project = create_project(client, token, name="Linked", agent_ids=[agent["id"]])
    assert project["agent_ids"] == [agent["id"]]

    agent_after = client.get(f"/api/mc/agents/{agent['id']}", headers=auth(token)).json()
    assert agent_after["project_ids"] == [project["id"]]

    patched = client.patch(
        f"/api/mc/projects/{project['id']}", json={"agent_ids": []}, headers=auth(token)
    ).json()
    assert patched["agent_ids"] == []
    assert client.get(f"/api/mc/agents/{agent['id']}", headers=auth(token)).json()["project_ids"] == []

    unknown = client.post(
        "/api/mc/projects", json={"name": "Bad", "agent_ids": ["missing-agent"]}, headers=auth(token)
    )
    assert unknown.status_code == 404
    assert "Unknown agent" in unknown.json()["detail"]


def test_tasks_crud_filters_and_validation(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="Ops")
    other_project = create_project(client, token, name="Other")
    agent = create_agent(client, token, name="Worker")

    task = create_task(
        client,
        token,
        project["id"],
        title="Write report",
        description="Detailed",
        assignee_agent_id=agent["id"],
    )
    assert task["project_id"] == project["id"]
    assert task["status"] == "queued"
    assert task["assignee_agent_id"] == agent["id"]
    assert task["created_by"]

    second = create_task(client, token, project["id"], title="Second", status="in_progress")
    create_task(client, token, other_project["id"], title="Elsewhere", status="done")

    listed = client.get(f"/api/mc/tasks?project_id={project['id']}", headers=auth(token)).json()
    assert listed["total"] == 2
    assert {item["id"] for item in listed["items"]} == {task["id"], second["id"]}

    by_status = client.get(
        f"/api/mc/tasks?project_id={project['id']}&status=in_progress", headers=auth(token)
    ).json()
    assert by_status["total"] == 1
    assert by_status["items"][0]["id"] == second["id"]

    by_assignee = client.get(f"/api/mc/tasks?assignee_agent_id={agent['id']}", headers=auth(token)).json()
    assert by_assignee["total"] == 1

    patched = client.patch(
        f"/api/mc/tasks/{task['id']}",
        json={"status": "done", "result": "All finished", "assignee_agent_id": None},
        headers=auth(token),
    )
    assert patched.status_code == 200
    body = patched.json()
    assert body["status"] == "done"
    assert body["result"] == "All finished"
    assert body["assignee_agent_id"] is None

    # Clearing/resetting again works; unknown IDs are rejected.
    assert client.patch(
        f"/api/mc/tasks/{task['id']}", json={"assignee_agent_id": "no-such-agent"}, headers=auth(token)
    ).status_code == 404
    bad_status = client.patch(f"/api/mc/tasks/{task['id']}", json={"status": "bogus"}, headers=auth(token))
    assert bad_status.status_code == 422
    assert isinstance(bad_status.json()["detail"], str)

    missing_project = client.post(
        "/api/mc/tasks", json={"project_id": "missing", "title": "x"}, headers=auth(token)
    )
    assert missing_project.status_code == 404
    missing_assignee = client.post(
        "/api/mc/tasks",
        json={"project_id": project["id"], "title": "x", "assignee_agent_id": "missing"},
        headers=auth(token),
    )
    assert missing_assignee.status_code == 404
    empty_title = client.post(
        "/api/mc/tasks", json={"project_id": project["id"], "title": "   "}, headers=auth(token)
    )
    assert empty_title.status_code == 422

    assert client.delete(f"/api/mc/tasks/{task['id']}", headers=auth(token)).status_code == 204
    assert client.get(f"/api/mc/tasks/{task['id']}", headers=auth(token)).status_code == 404
    assert client.delete("/api/mc/tasks/missing", headers=auth(token)).status_code == 404


def test_task_delete_cascades_messages_and_unlinks_approvals(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    task = create_task(client, token, project["id"])
    msg = client.post(
        f"/api/mc/tasks/{task['id']}/messages", json={"body": "comment"}, headers=auth(token)
    )
    assert msg.status_code == 201
    approval = create_approval(client, token, title="Ship it", task_id=task["id"])

    assert client.delete(f"/api/mc/tasks/{task['id']}", headers=auth(token)).status_code == 409
    assert client.patch(f"/api/mc/tasks/{task['id']}", json={"status": "done"}, headers=auth(token)).status_code == 200
    assert client.delete(f"/api/mc/tasks/{task['id']}", headers=auth(token)).status_code == 204
    messages = client.get("/api/mc/messages", headers=auth(token)).json()
    assert all(item["task_id"] != task["id"] for item in messages["items"])
    fetched = client.get(f"/api/mc/approvals/{approval['id']}", headers=auth(token)).json()
    assert fetched["task_id"] is None
    assert fetched["project_id"] == project["id"]


def test_project_delete_cascades_tasks_messages_and_unlinks_approvals(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    task = create_task(client, token, project["id"])
    post_message(client, token, "hello", project_id=project["id"])
    post_message(client, token, "task note", task_id=task["id"])
    approval = create_approval(client, token, title="Approve", project_id=project["id"], task_id=task["id"])

    assert client.delete(f"/api/mc/projects/{project['id']}", headers=auth(token)).status_code == 204
    assert client.get(f"/api/mc/tasks/{task['id']}", headers=auth(token)).status_code == 404
    assert client.get("/api/mc/messages", headers=auth(token)).json()["total"] == 0
    fetched = client.get(f"/api/mc/approvals/{approval['id']}", headers=auth(token)).json()
    assert fetched["project_id"] is None
    assert fetched["task_id"] is None


def test_member_can_work_but_cannot_administer(client):
    admin = setup_admin(client)
    member = create_member(client)
    admin_token = admin["token"]
    member_token = member["token"]

    # Members can create/update projects and tasks.
    project = create_project(client, member_token, name="Member Project")
    task = create_task(client, member_token, project["id"], title="Member task")
    patched = client.patch(
        f"/api/mc/projects/{project['id']}", json={"description": "ok"}, headers=auth(member_token)
    )
    assert patched.status_code == 200

    # Admin-only mutations are forbidden for members.
    assert client.post("/api/mc/agents", json={"name": "X"}, headers=auth(member_token)).status_code == 403
    assert (
        client.post(
            "/api/mc/agents", json={"name": "X"}, headers=auth(member_token)
        ).json()["detail"]
        == "Admin privileges required"
    )
    agent = create_agent(client, admin_token, name="Scout")
    assert client.patch(f"/api/mc/agents/{agent['id']}", json={"name": "Y"}, headers=auth(member_token)).status_code == 403
    assert client.delete(f"/api/mc/agents/{agent['id']}", headers=auth(member_token)).status_code == 403
    assert client.get(f"/api/mc/agents/{agent['id']}/tokens", headers=auth(member_token)).status_code == 403
    assert (
        client.post(f"/api/mc/agents/{agent['id']}/tokens", headers=auth(member_token)).status_code == 403
    )
    assert client.delete(f"/api/mc/projects/{project['id']}", headers=auth(member_token)).status_code == 403
    assert client.patch("/api/mc/settings", json={"instance_name": "Nope"}, headers=auth(member_token)).status_code == 403

    # Member can still read.
    assert client.get("/api/mc/projects", headers=auth(member_token)).status_code == 200
    assert client.get("/api/mc/audit", headers=auth(member_token)).status_code == 200
    assert client.get(f"/api/mc/tasks/{task['id']}", headers=auth(member_token)).status_code == 200

    # Member can delete their own-created tasks once terminal (non-admin user action).
    assert client.delete(f"/api/mc/tasks/{task['id']}", headers=auth(member_token)).status_code == 409
    assert client.patch(f"/api/mc/tasks/{task['id']}", json={"status": "done"}, headers=auth(member_token)).status_code == 200
    assert client.delete(f"/api/mc/tasks/{task['id']}", headers=auth(member_token)).status_code == 204
