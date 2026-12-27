"""Tests for Tier 1.5 artifact storage, visibility, preview, download and deletion."""

from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path

import pytest

from app import events
from app.config import get_settings
from app.database import SessionLocal
from tests.helpers import (
    auth,
    create_agent,
    create_member,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)

MAX_UPLOAD_BYTES = 8 * 1024 * 1024
PREVIEW_LIMIT = 64 * 1024


def _storage_dir() -> Path:
    return Path(get_settings().data_dir) / "artifacts"


def _artifact_count() -> int:
    from app.models_artifacts import Artifact

    db = SessionLocal()
    try:
        return db.query(Artifact).count()
    finally:
        db.close()


def _upload_json(
    client,
    token: str,
    project_id: str,
    *,
    filename: str = "notes.md",
    data: bytes = b"# Deliverable\n\nDone.",
    content_type: str | None = "text/markdown",
    **extra,
):
    payload = {
        "filename": filename,
        "content_base64": base64.b64encode(data).decode("ascii"),
        "project_id": project_id,
        **extra,
    }
    if content_type is not None:
        payload["content_type"] = content_type
    return client.post("/api/mc/artifacts", json=payload, headers=auth(token))


def _upload_multipart(
    client,
    token: str,
    project_id: str | None,
    *,
    filename: str = "report.txt",
    data: bytes = b"hello artifact",
    content_type: str = "text/plain",
    **fields,
):
    form = {k: str(v) for k, v in fields.items() if v is not None}
    if project_id is not None:
        form["project_id"] = project_id
    return client.post(
        "/api/mc/artifacts",
        data=form,
        files={"file": (filename, data, content_type)},
        headers=auth(token),
    )


def _agent_token(client, admin_token: str, name: str, project_ids=None, scopes=None) -> tuple[dict, str]:
    agent = create_agent(client, admin_token, name=name, project_ids=project_ids or [])
    token = issue_token(
        client,
        admin_token,
        agent["id"],
        {"scopes": scopes if scopes is not None else ["tasks:read", "tasks:write"]},
    )["token"]
    return agent, token


def test_unauthenticated_requests_are_rejected(client):
    assert client.get("/api/mc/artifacts").status_code == 401
    assert client.post("/api/mc/artifacts", json={}).status_code == 401
    assert client.get("/api/mc/artifacts/missing").status_code == 401
    assert client.get("/api/mc/artifacts/missing/content").status_code == 401
    assert client.get("/api/mc/artifacts/missing/preview").status_code == 401
    assert client.delete("/api/mc/artifacts/missing").status_code == 401


def test_multipart_upload_sha_size_storage_preview_and_download(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="Deliverables")
    task = create_task(client, token, project["id"], title="Write report")
    payload = b"plain text deliverable with unicode \xc3\xa9\x00\xff\n"

    response = _upload_multipart(
        client,
        token,
        project["id"],
        filename="report.txt",
        data=payload,
        content_type="text/plain; charset=utf-8",
        task_id=task["id"],
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["filename"] == "report.txt"
    assert body["content_type"] == "text/plain"
    assert body["size_bytes"] == len(payload)
    assert body["sha256"] == hashlib.sha256(payload).hexdigest()
    assert body["project_id"] == project["id"]
    assert body["task_id"] == task["id"]
    assert body["uploaded_by_type"] == "user"
    assert body["preview_kind"] == "text"
    assert "storage_key" not in body  # internal storage details stay private

    storage_path = _storage_dir() / f"{body['id']}.bin"
    assert storage_path.is_file()
    assert storage_path.read_bytes() == payload

    download = client.get(f"/api/mc/artifacts/{body['id']}/content", headers=auth(token))
    assert download.status_code == 200
    assert download.content == payload
    assert download.headers["content-type"].startswith("text/plain")
    assert "attachment" in download.headers["content-disposition"]
    assert "\r" not in download.headers["content-disposition"]
    assert "\n" not in download.headers["content-disposition"]

    preview = client.get(f"/api/mc/artifacts/{body['id']}/preview", headers=auth(token))
    assert preview.status_code == 200
    assert preview.json()["preview_kind"] == "text"
    assert preview.json()["truncated"] is False
    assert "plain text deliverable" in preview.json()["text"]


def test_json_base64_markdown_upload_and_source_preview(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    source = "# Title\n\n**bold** and <script>window.pwned = true</script>\n"
    response = _upload_json(client, token, project["id"], data=source.encode(), filename="README.md")
    assert response.status_code == 201, response.text
    artifact = response.json()
    assert artifact["preview_kind"] == "markdown"
    assert artifact["sha256"] == hashlib.sha256(source.encode()).hexdigest()

    preview = client.get(f"/api/mc/artifacts/{artifact['id']}/preview", headers=auth(token))
    assert preview.status_code == 200
    data = preview.json()
    assert data["preview_kind"] == "markdown"
    assert data["text"] == source
    assert data["truncated"] is False
    assert "<html" not in preview.headers["content-type"]


def test_invalid_base64_malformed_json_and_non_object_rejected_without_side_effects(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    before = _artifact_count()

    invalid_b64 = client.post(
        "/api/mc/artifacts",
        json={"project_id": project["id"], "filename": "a.txt", "content_base64": "@@not-base64@@"},
        headers=auth(token),
    )
    assert invalid_b64.status_code in (400, 422)
    malformed = client.post(
        "/api/mc/artifacts",
        content=b'{"project_id": broken',
        headers={**auth(token), "Content-Type": "application/json"},
    )
    assert malformed.status_code == 422
    non_object = client.post(
        "/api/mc/artifacts",
        json=[1, 2, 3],
        headers=auth(token),
    )
    assert non_object.status_code == 422
    assert _artifact_count() == before
    storage = _storage_dir()
    if storage.exists():
        assert not [p for p in storage.glob("*.tmp") if p.is_file()]


def test_oversized_multipart_rejected_413_without_row_or_file(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    before = _artifact_count()
    response = _upload_multipart(
        client,
        token,
        project["id"],
        data=b"x" * (MAX_UPLOAD_BYTES + 1),
        filename="too-big.bin",
        content_type="application/octet-stream",
    )
    assert response.status_code == 413
    assert _artifact_count() == before


def test_oversized_base64_and_json_envelope_rejected_413(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    before = _artifact_count()

    too_many_b64_chars = "A" * (12 * 1024 * 1024 + 1)
    response = client.post(
        "/api/mc/artifacts",
        json={"project_id": project["id"], "filename": "huge.bin", "content_base64": too_many_b64_chars},
        headers=auth(token),
    )
    assert response.status_code == 413

    raw_oversized_body = b'{"pad":"' + (b"A" * (12 * 1024 * 1024 + 32)) + b'"}'
    raw_response = client.post(
        "/api/mc/artifacts",
        content=raw_oversized_body,
        headers={**auth(token), "Content-Type": "application/json"},
    )
    assert raw_response.status_code == 413
    assert _artifact_count() == before


def test_decoded_base64_over_8_mib_rejected_413(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    encoded = base64.b64encode(b"z" * (MAX_UPLOAD_BYTES + 1)).decode("ascii")
    assert len(encoded) < 12 * 1024 * 1024
    response = client.post(
        "/api/mc/artifacts",
        json={"project_id": project["id"], "filename": "9mb.bin", "content_base64": encoded},
        headers=auth(token),
    )
    assert response.status_code == 413
    assert client.get("/api/mc/artifacts", headers=auth(token)).json()["total"] == 0


@pytest.mark.parametrize(
    "raw_name,expected",
    [
        ("../../evil.sh", "evil.sh"),
        ("..\\..\\evil2.sh", "evil2.sh"),
        ("folder/nested/keep.md", "keep.md"),
        ("bad\r\nname\t.txt", "badname.txt"),
        ("../../", "artifact.bin"),
        ("", "artifact.bin"),
    ],
)
def test_filename_sanitization_and_traversal_containment(client, raw_name, expected):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    data_dir = Path(get_settings().data_dir).resolve()
    before_entries = set(data_dir.iterdir())

    response = _upload_json(
        client,
        token,
        project["id"],
        filename=raw_name,
        data=b"#!/bin/sh\necho safe\n",
        content_type="text/plain",
    )
    assert response.status_code == 201, response.text
    artifact = response.json()
    assert artifact["filename"] == expected
    assert "/" not in artifact["filename"] and "\\" not in artifact["filename"]

    storage_dir = _storage_dir().resolve()
    stored = (storage_dir / f"{artifact['id']}.bin").resolve()
    assert stored.parent == storage_dir
    assert stored.is_file()
    assert stored.name == f"{artifact['id']}.bin"
    # No file was written using the attacker-supplied name anywhere under data_dir.
    assert not (data_dir / "evil.sh").exists()
    assert not (data_dir / "evil2.sh").exists()
    assert not (data_dir.parent / "evil.sh").exists()
    new_top_level = set(data_dir.iterdir()) - before_entries
    assert new_top_level <= {storage_dir}

    download = client.get(f"/api/mc/artifacts/{artifact['id']}/content", headers=auth(token))
    disposition = download.headers["content-disposition"]
    assert "\r" not in disposition and "\n" not in disposition
    assert "attachment" in disposition


def test_long_filename_capped_at_255_chars(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    response = _upload_json(client, token, project["id"], filename="a" * 400 + ".txt")
    assert response.status_code == 201
    filename = response.json()["filename"]
    assert len(filename) == 255


def test_content_type_allowlist_and_safe_html_preview(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)

    html = _upload_json(
        client, token, project["id"], filename="page.html", content_type="text/html", data=b"<h1>Hi</h1><script>alert(1)</script>"
    ).json()
    assert html["content_type"] == "text/html"
    assert html["preview_kind"] == "text"
    preview = client.get(f"/api/mc/artifacts/{html['id']}/preview", headers=auth(token)).json()
    assert preview["preview_kind"] == "text"
    assert "<script>alert(1)</script>" in preview["text"]

    executable = _upload_json(
        client,
        token,
        project["id"],
        filename="run.sh",
        content_type="application/x-msdownload",
        data=b"MZ\x90\x00binary",
    ).json()
    assert executable["content_type"] == "application/octet-stream"
    assert executable["preview_kind"] == "none"
    binary_preview = client.get(f"/api/mc/artifacts/{executable['id']}/preview", headers=auth(token)).json()
    assert binary_preview == {"artifact_id": executable["id"], "preview_kind": "none", "text": None, "truncated": False}

    svg = _upload_json(
        client, token, project["id"], filename="logo.svg", content_type="image/svg+xml", data=b"<svg onload=alert(1)>"
    ).json()
    assert svg["content_type"] == "image/svg+xml"
    assert svg["preview_kind"] == "none"
    assert client.get(f"/api/mc/artifacts/{svg['id']}/preview", headers=auth(token)).json()["text"] is None


def test_preview_truncation_and_safe_extension_fallback(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    long_text = "α" * (PREVIEW_LIMIT + 1000)  # multi-byte characters cut on byte boundary
    artifact = _upload_json(
        client, token, project["id"], filename="large.log", content_type="text/plain", data=long_text.encode("utf-8")
    ).json()
    preview = client.get(f"/api/mc/artifacts/{artifact['id']}/preview", headers=auth(token)).json()
    assert preview["truncated"] is True
    assert len(preview["text"].encode("utf-8")) <= PREVIEW_LIMIT
    assert "α" in preview["text"]

    log_as_octet = _upload_json(
        client, token, project["id"], filename="build.log", content_type="application/octet-stream", data=b"line 1\nline 2"
    ).json()
    assert log_as_octet["preview_kind"] == "text"
    assert client.get(f"/api/mc/artifacts/{log_as_octet['id']}/preview", headers=auth(token)).json()["text"] == "line 1\nline 2"


def test_empty_file_upload_supported(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    response = _upload_json(client, token, project["id"], filename="empty.txt", data=b"")
    assert response.status_code == 201
    body = response.json()
    assert body["size_bytes"] == 0
    assert body["sha256"] == hashlib.sha256(b"").hexdigest()
    download = client.get(f"/api/mc/artifacts/{body['id']}/content", headers=auth(token))
    assert download.content == b""


def test_list_filters_pagination_total_and_sort_order(client):
    token = setup_admin(client)["token"]
    p1 = create_project(client, token, name="P1")
    p2 = create_project(client, token, name="P2")
    agent = create_agent(client, token, name="Associated", project_ids=[p1["id"]])
    t1 = create_task(client, token, p1["id"], title="Task 1")
    t2 = create_task(client, token, p1["id"], title="Task 2")

    a1 = _upload_json(client, token, p1["id"], filename="one.md", task_id=t1["id"], agent_id=agent["id"]).json()
    a2 = _upload_json(client, token, p1["id"], filename="two.txt", content_type="text/plain", task_id=t2["id"]).json()
    a3 = _upload_json(client, token, p2["id"], filename="three.pdf", content_type="application/pdf", data=b"%PDF").json()
    assert a1["id"] and a2["id"] and a3["id"]

    all_items = client.get("/api/mc/artifacts", headers=auth(token)).json()
    assert all_items["total"] == 3
    timestamps = [item["created_at"] for item in all_items["items"]]
    assert timestamps == sorted(timestamps, reverse=True)

    by_project = client.get(f"/api/mc/artifacts?project_id={p1['id']}", headers=auth(token)).json()
    assert by_project["total"] == 2
    by_task = client.get(f"/api/mc/artifacts?task_id={t1['id']}", headers=auth(token)).json()
    assert by_task["total"] == 1 and by_task["items"][0]["id"] == a1["id"]
    by_agent = client.get(f"/api/mc/artifacts?agent_id={agent['id']}", headers=auth(token)).json()
    assert by_agent["total"] == 1 and by_agent["items"][0]["id"] == a1["id"]

    page = client.get(f"/api/mc/artifacts?project_id={p1['id']}&limit=1&offset=1", headers=auth(token)).json()
    assert page["total"] == 2 and len(page["items"]) == 1
    assert page["items"][0]["id"] != by_project["items"][0]["id"]

    assert client.get("/api/mc/artifacts?limit=0", headers=auth(token)).status_code == 422
    assert client.get("/api/mc/artifacts?limit=501", headers=auth(token)).status_code == 422
    assert client.get("/api/mc/artifacts?offset=-1", headers=auth(token)).status_code == 422
    foreign_project_id = "00000000-0000-0000-0000-000000000001"
    # Users can see all projects, so nonexistent project_id is 404 via project lookup.
    assert client.get(f"/api/mc/artifacts?project_id={foreign_project_id}", headers=auth(token)).status_code == 404


def test_agent_cannot_read_preview_download_or_list_foreign_project(client):
    admin_token = setup_admin(client)["token"]
    shared = create_project(client, admin_token, name="Shared")
    secret_project = create_project(client, admin_token, name="Private")
    agent_a, token_a = _agent_token(client, admin_token, "Agent A", [shared["id"]])
    agent_b, _ = _agent_token(client, admin_token, "Agent B", [secret_project["id"]])

    secret = _upload_json(
        client, admin_token, secret_project["id"], filename="secret-plan.md", data=b"TOP SECRET PLAN"
    ).json()
    shared_item = _upload_json(client, admin_token, shared["id"], filename="shared.md", data=b"shared body").json()
    assert agent_a["id"] != agent_b["id"]

    listed = client.get("/api/mc/artifacts", headers=auth(token_a)).json()
    assert listed["total"] == 1
    assert [row["id"] for row in listed["items"]] == [shared_item["id"]]

    assert client.get(f"/api/mc/artifacts/{secret['id']}", headers=auth(token_a)).status_code == 404
    assert client.get(f"/api/mc/artifacts/{secret['id']}/content", headers=auth(token_a)).status_code == 404
    assert client.get(f"/api/mc/artifacts/{secret['id']}/preview", headers=auth(token_a)).status_code == 404
    assert client.get(f"/api/mc/artifacts?project_id={secret_project['id']}", headers=auth(token_a)).status_code == 404

    upload_foreign = _upload_json(client, token_a, secret_project["id"])
    assert upload_foreign.status_code == 404
    assert client.get(f"/api/mc/artifacts/{secret['id']}", headers=auth(admin_token)).status_code == 200


def test_agent_can_read_project_peer_artifacts_and_visibility_by_own_agent_id(client):
    admin_token = setup_admin(client)["token"]
    shared = create_project(client, admin_token, name="Shared")
    _agent_token(client, admin_token, "Placeholder")  # no membership
    agent_a, token_a = _agent_token(client, admin_token, "Peer A", [shared["id"]])
    peer, token_peer = _agent_token(client, admin_token, "Peer B", [shared["id"]])

    peer_upload = _upload_json(client, token_peer, shared["id"], filename="peer.md", data=b"from peer").json()
    assert peer_upload["agent_id"] == peer["id"]
    assert peer_upload["uploaded_by_type"] == "agent"
    assert client.get(f"/api/mc/artifacts/{peer_upload['id']}", headers=auth(token_a)).status_code == 200
    assert client.get(f"/api/mc/artifacts/{peer_upload['id']}/content", headers=auth(token_a)).content == b"from peer"

    # Explicitly associated agent_id also makes an artifact visible to that agent.
    associated = _upload_json(
        client, admin_token, shared["id"], filename="for-a.md", agent_id=agent_a["id"], data=b"for A"
    ).json()
    assert client.get(f"/api/mc/artifacts/{associated['id']}", headers=auth(token_a)).status_code == 200


def test_agent_upload_scope_attribution_and_self_association_enforced(client):
    admin_token = setup_admin(client)["token"]
    project = create_project(client, admin_token, name="Agent writes")
    other_agent = create_agent(client, admin_token, name="Other", project_ids=[project["id"]])
    agent, write_token = _agent_token(client, admin_token, "Writer", [project["id"]], ["tasks:write"])
    _, read_only_token = _agent_token(client, admin_token, "ReadOnly", [project["id"]], ["tasks:read"])
    before = _artifact_count()

    denied_scope = _upload_json(client, read_only_token, project["id"])
    assert denied_scope.status_code == 403
    assert _artifact_count() == before

    spoofed = _upload_json(client, write_token, project["id"], agent_id=other_agent["id"])
    assert spoofed.status_code in (400, 403)
    assert _artifact_count() == before

    own = _upload_json(client, write_token, project["id"], agent_id=agent["id"])
    assert own.status_code == 201
    body = own.json()
    assert body["agent_id"] == agent["id"]
    assert body["uploaded_by_type"] == "agent"
    assert body["uploaded_by_id"] == agent["id"]

    default_own = _upload_json(client, write_token, project["id"])
    assert default_own.status_code == 201
    assert default_own.json()["agent_id"] == agent["id"]


def test_upload_task_and_agent_validation_errors_leave_no_artifacts(client):
    token = setup_admin(client)["token"]
    p1 = create_project(client, token, name="One")
    p2 = create_project(client, token, name="Two")
    task_other = create_task(client, token, p2["id"], title="Other project task")
    before = _artifact_count()

    missing_task = _upload_json(client, token, p1["id"], task_id="missing-task-id")
    assert missing_task.status_code == 404
    wrong_project_task = _upload_json(client, token, p1["id"], task_id=task_other["id"])
    assert wrong_project_task.status_code == 400
    missing_project = _upload_json(client, token, "missing-project-id")
    assert missing_project.status_code == 404
    missing_agent = _upload_json(client, token, p1["id"], agent_id="missing-agent-id")
    assert missing_agent.status_code == 404
    missing_project_multipart = _upload_multipart(client, token, None)
    assert missing_project_multipart.status_code == 422
    missing_file = client.post(
        "/api/mc/artifacts", data={"project_id": p1["id"]}, headers=auth(token)
    )
    assert missing_file.status_code in (400, 422)

    assert _artifact_count() == before


def test_member_and_admin_access_shared_project_and_operator_delete_permissions(client):
    admin_token = setup_admin(client)["token"]
    member_session = create_member(client)
    member_token = member_session["token"]
    shared = create_project(client, admin_token, name="Shared ops")
    artifact = _upload_json(client, admin_token, shared["id"], filename="ops.md", data=b"ops runbook").json()

    assert client.get("/api/mc/artifacts", headers=auth(member_token)).json()["total"] == 1
    assert client.get(f"/api/mc/artifacts/{artifact['id']}", headers=auth(member_token)).status_code == 200
    assert client.get(f"/api/mc/artifacts/{artifact['id']}/content", headers=auth(member_token)).content == b"ops runbook"
    member_upload = _upload_json(client, member_token, shared["id"], filename="member.txt", content_type="text/plain")
    assert member_upload.status_code == 201

    # Agent bearer tokens cannot delete even a visible artifact.
    _, agent_token = _agent_token(client, admin_token, "Member project agent", [shared["id"]])
    assert client.delete(f"/api/mc/artifacts/{artifact['id']}", headers=auth(agent_token)).status_code in (401, 403)
    assert client.get(f"/api/mc/artifacts/{artifact['id']}", headers=auth(admin_token)).status_code == 200

    # Member users are operators and can delete.
    deleted_by_member = client.delete(f"/api/mc/artifacts/{artifact['id']}", headers=auth(member_token))
    assert deleted_by_member.status_code == 204
    assert client.delete(f"/api/mc/artifacts/{member_upload.json()['id']}", headers=auth(admin_token)).status_code == 204


def test_delete_removes_row_and_file_and_emits_audit_and_sse(client):
    from app.models_artifacts import Artifact

    token = setup_admin(client)["token"]
    project = create_project(client, token)
    secret_marker = "super-secret-content-marker-918273"
    artifact = _upload_json(client, token, project["id"], filename="delete-me.txt", content_type="text/plain", data=secret_marker.encode()).json()
    storage_path = _storage_dir() / f"{artifact['id']}.bin"
    assert storage_path.exists()

    sub = events.subscribe("operator")
    try:
        # Drain any event published before subscribing (none expected) and test deletion.
        response = client.delete(f"/api/mc/artifacts/{artifact['id']}", headers=auth(token))
        assert response.status_code == 204
        assert response.content == b""
        assert not storage_path.exists()
        assert client.get(f"/api/mc/artifacts/{artifact['id']}", headers=auth(token)).status_code == 404
        assert client.get(f"/api/mc/artifacts/{artifact['id']}/content", headers=auth(token)).status_code == 404
        assert client.get(f"/api/mc/artifacts/{artifact['id']}/preview", headers=auth(token)).status_code == 404
        assert client.delete(f"/api/mc/artifacts/{artifact['id']}", headers=auth(token)).status_code == 404

        event = sub.queue.get(timeout=1.0)
        assert event["type"] == "artifact.deleted"
        assert event["data"]["id"] == artifact["id"]
        assert secret_marker not in json.dumps(event)
    finally:
        events.unsubscribe(sub)

    db = SessionLocal()
    try:
        assert db.get(Artifact, artifact["id"]) is None
        from app import models

        audits = db.query(models.AuditEvent).filter(models.AuditEvent.action.in_(("artifact.created", "artifact.deleted"))).all()
        assert {row.action for row in audits} == {"artifact.created", "artifact.deleted"}
        for audit in audits:
            assert audit.actor_id is not None
            assert secret_marker not in (audit.summary or "")
            assert secret_marker not in json.dumps(audit.event_metadata or {})
        created_meta = next(row.event_metadata for row in audits if row.action == "artifact.created")
        assert created_meta["filename"] == "delete-me.txt"
        assert created_meta["size_bytes"] == len(secret_marker)
    finally:
        db.close()


def test_upload_emits_audit_and_sse_event_after_commit(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    sub = events.subscribe("operator")
    try:
        response = _upload_json(client, token, project["id"], filename="sse.md", data=b"hello-sse-body")
        assert response.status_code == 201
        artifact = response.json()
        event = sub.queue.get(timeout=1.0)
        assert event["type"] == "artifact.created"
        assert event["data"]["id"] == artifact["id"]
        assert event["data"]["project_id"] == project["id"]
        assert "hello-sse-body" not in json.dumps(event)
    finally:
        events.unsubscribe(sub)


def test_missing_storage_file_returns_404_on_content_and_text_preview(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    artifact = _upload_json(client, token, project["id"]).json()
    (_storage_dir() / f"{artifact['id']}.bin").unlink()
    assert client.get(f"/api/mc/artifacts/{artifact['id']}", headers=auth(token)).status_code == 200
    assert client.get(f"/api/mc/artifacts/{artifact['id']}/content", headers=auth(token)).status_code == 404
    assert client.get(f"/api/mc/artifacts/{artifact['id']}/preview", headers=auth(token)).status_code == 404


def test_task_delete_set_null_preserves_artifact(client):
    from app.models_artifacts import Artifact

    token = setup_admin(client)["token"]
    project = create_project(client, token)
    task = create_task(client, token, project["id"], status="cancelled")
    artifact = _upload_json(client, token, project["id"], task_id=task["id"], data=b"# survives").json()

    deleted = client.delete(f"/api/mc/tasks/{task['id']}", headers=auth(token))
    assert deleted.status_code == 204, deleted.text

    detail = client.get(f"/api/mc/artifacts/{artifact['id']}", headers=auth(token))
    assert detail.status_code == 200
    assert detail.json()["task_id"] is None
    assert client.get(f"/api/mc/artifacts/{artifact['id']}/content", headers=auth(token)).content == b"# survives"
    assert client.get(f"/api/mc/artifacts?task_id={task['id']}", headers=auth(token)).json()["total"] == 0

    db = SessionLocal()
    try:
        assert db.get(Artifact, artifact["id"]).task_id is None
    finally:
        db.close()


def test_project_delete_cascade_removes_project_artifacts(client):
    from app.models_artifacts import Artifact

    token = setup_admin(client)["token"]
    project = create_project(client, token)
    other = create_project(client, token, name="Keep me")
    task = create_task(client, token, project["id"], status="cancelled")
    first = _upload_json(client, token, project["id"], filename="a.md", task_id=task["id"]).json()
    second = _upload_json(client, token, project["id"], filename="b.txt", content_type="text/plain").json()
    keep = _upload_json(client, token, other["id"], filename="keep.txt", content_type="text/plain").json()

    response = client.delete(f"/api/mc/projects/{project['id']}", headers=auth(token))
    assert response.status_code == 204, response.text

    assert client.get(f"/api/mc/artifacts/{first['id']}", headers=auth(token)).status_code == 404
    assert client.get(f"/api/mc/artifacts/{second['id']}", headers=auth(token)).status_code == 404
    assert client.get(f"/api/mc/artifacts/{keep['id']}", headers=auth(token)).status_code == 200
    db = SessionLocal()
    try:
        assert db.get(Artifact, first["id"]) is None
        assert db.get(Artifact, second["id"]) is None
    finally:
        db.close()


def test_artifact_agent_fk_set_null_when_agent_deleted(client):
    admin_token = setup_admin(client)["token"]
    project = create_project(client, admin_token)
    agent = create_agent(client, admin_token, name="Ephemeral", project_ids=[project["id"]])
    artifact = _upload_json(client, admin_token, project["id"], agent_id=agent["id"]).json()
    assert client.delete(f"/api/mc/agents/{agent['id']}", headers=auth(admin_token)).status_code == 204
    detail = client.get(f"/api/mc/artifacts/{artifact['id']}", headers=auth(admin_token))
    assert detail.status_code == 200
    assert detail.json()["agent_id"] is None


def test_exact_8_mib_boundary_upload_accepted_and_non_file_field_rejected(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    payload = b"q" * MAX_UPLOAD_BYTES
    response = _upload_json(client, token, project["id"], filename="exact.bin", content_type="application/octet-stream", data=payload)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["size_bytes"] == MAX_UPLOAD_BYTES
    downloaded = client.get(f"/api/mc/artifacts/{body['id']}/content", headers=auth(token))
    assert downloaded.status_code == 200 and len(downloaded.content) == MAX_UPLOAD_BYTES

    fake_multipart_file = client.post(
        "/api/mc/artifacts",
        data={"project_id": project["id"], "file": "not an uploaded file part"},
        headers=auth(token),
    )
    assert fake_multipart_file.status_code in (400, 422)


def test_stale_files_from_other_ids_never_collide(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    storage = _storage_dir()
    storage.mkdir(parents=True, exist_ok=True)
    stale_id = "00000000-0000-0000-0000-00000000dead"
    (storage / f"{stale_id}.bin").write_bytes(b"stale payload from prior test")

    first = _upload_json(client, token, project["id"], filename="same.md", data=b"fresh one").json()
    second = _upload_json(client, token, project["id"], filename="same.md", data=b"fresh two").json()
    assert first["id"] != second["id"]
    assert client.get(f"/api/mc/artifacts/{first['id']}/content", headers=auth(token)).content == b"fresh one"
    assert client.get(f"/api/mc/artifacts/{second['id']}/content", headers=auth(token)).content == b"fresh two"
    assert client.get(f"/api/mc/artifacts/{stale_id}", headers=auth(token)).status_code == 404
    assert (storage / f"{stale_id}.bin").read_bytes() == b"stale payload from prior test"
