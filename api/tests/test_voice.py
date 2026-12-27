"""Tier 3.14 voice conversation sessions, chat routing, sync, and isolation tests."""

from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app import events, models
from app.database import SessionLocal
from app.models import utcnow
from app.models_voice import VoiceSession, VoiceTurn

from tests.helpers import (
    auth,
    create_agent,
    create_member,
    create_project,
    issue_token,
    setup_admin,
)

BASE = "/api/mc/voice"


def _setup_agent(client, token: str, name: str = "Scout") -> tuple[dict, str]:
    agent = create_agent(
        client,
        token,
        name=name,
        scopes=["messages:read", "messages:write"],
    )
    issued = issue_token(
        client,
        token,
        agent["id"],
        {"scopes": ["messages:read", "messages:write"]},
    )
    return agent, issued["token"]


def _create_session(client, token: str, **payload) -> dict:
    resp = client.post(f"{BASE}/sessions", json=payload, headers=auth(token))
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_capabilities_local_first_no_secrets(client):
    admin = setup_admin(client)
    resp = client.get(f"{BASE}/capabilities", headers=auth(admin["token"]))
    assert resp.status_code == 200
    body = resp.json()
    assert body["stt_backend"] == "browser"
    assert body["tts_backend"] == "browser-local"
    assert body["local_first"] is True
    assert "text mode" in body["notes"].lower()
    assert "browser vendor" in body["notes"].lower()
    assert admin["token"] not in resp.text


def test_create_notes_and_agent_sessions_and_validation(client):
    admin = setup_admin(client)
    token = admin["token"]
    agent, _ = _setup_agent(client, token, name="Aurora")

    notes = _create_session(client, token)
    assert notes["agent_id"] is None
    assert notes["title"] == "Voice notes"
    assert notes["status"] == "active"
    assert notes["speak_replies"] is False
    assert notes["turn_count"] == 0
    assert notes["user_id"] == admin["user"]["id"]

    bound = _create_session(client, token, agent_id=agent["id"], speak_replies=True)
    assert bound["agent_id"] == agent["id"]
    assert bound["title"] == f"Voice with {agent['name']}"
    assert bound["speak_replies"] is True
    assert bound["turn_count"] == 0

    custom = _create_session(client, token, title="  Standup notes  ")
    assert custom["title"] == "Standup notes"

    missing_agent = client.post(
        f"{BASE}/sessions", json={"agent_id": "does-not-exist"}, headers=auth(token)
    )
    assert missing_agent.status_code == 404

    project = create_project(client, token, name="Voice Project")
    with_project = _create_session(client, token, project_id=project["id"])
    assert with_project["project_id"] == project["id"]
    missing_project = client.post(
        f"{BASE}/sessions", json={"project_id": "missing-project"}, headers=auth(token)
    )
    assert missing_project.status_code == 404

    too_long_title = client.post(f"{BASE}/sessions", json={"title": "x" * 201}, headers=auth(token))
    assert too_long_title.status_code == 422


def test_notes_turns_sources_and_turn_count(client):
    admin = setup_admin(client)
    token = admin["token"]
    session = _create_session(client, token)

    r1 = client.post(
        f"{BASE}/sessions/{session['id']}/turns",
        json={"text": "  First note  ", "source": "speech"},
        headers=auth(token),
    )
    assert r1.status_code == 201, r1.text
    turn1 = r1.json()
    assert turn1["role"] == "operator"
    assert turn1["text"] == "First note"
    assert turn1["source"] == "speech"
    assert turn1["message_id"] is None

    r2 = client.post(
        f"{BASE}/sessions/{session['id']}/turns",
        json={"text": "Typed follow-up"},
        headers=auth(token),
    )
    assert r2.status_code == 201
    assert r2.json()["source"] == "text"

    detail = client.get(f"{BASE}/sessions/{session['id']}", headers=auth(token))
    assert detail.status_code == 200
    assert detail.json()["session"]["turn_count"] == 2
    assert [t["text"] for t in detail.json()["turns"]] == ["First note", "Typed follow-up"]

    listed = client.get(f"{BASE}/sessions", headers=auth(token)).json()
    item = next(i for i in listed["items"] if i["id"] == session["id"])
    assert item["turn_count"] == 2


def test_turn_validation_rejects_bad_input_without_mutation(client):
    admin = setup_admin(client)
    token = admin["token"]
    session = _create_session(client, token)
    sid = session["id"]

    bad_payloads = [
        {"text": ""},
        {"text": "   \n\t  "},
        {"text": "x" * 4001},
        {"text": "valid words", "source": "carrier-pigeon"},
        {"text": "valid words", "source": "system"},
    ]
    for payload in bad_payloads:
        resp = client.post(f"{BASE}/sessions/{sid}/turns", json=payload, headers=auth(token))
        assert resp.status_code == 422, (payload, resp.text)

    boundary = client.post(
        f"{BASE}/sessions/{sid}/turns", json={"text": "y" * 4000}, headers=auth(token)
    )
    assert boundary.status_code == 201

    detail = client.get(f"{BASE}/sessions/{sid}", headers=auth(token)).json()
    assert len(detail["turns"]) == 1


def test_agent_bound_turn_routes_message_and_emits_sse_and_agent_polls_it(client, monkeypatch):
    admin = setup_admin(client)
    token = admin["token"]
    agent, agent_token = _setup_agent(client, token)
    emitted = []
    monkeypatch.setattr(events, "emit_message_created", lambda msg: emitted.append(msg.id))

    session = _create_session(client, token, agent_id=agent["id"])
    resp = client.post(
        f"{BASE}/sessions/{session['id']}/turns",
        json={"text": "Voice command for Scout", "source": "speech"},
        headers=auth(token),
    )
    assert resp.status_code == 201, resp.text
    turn = resp.json()
    assert turn["message_id"] is not None
    assert turn["role"] == "operator"
    assert emitted == [turn["message_id"]]

    user_msgs = client.get(
        f"/api/mc/messages?agent_id={agent['id']}", headers=auth(token)
    ).json()["items"]
    ours = [m for m in user_msgs if m["id"] == turn["message_id"]]
    assert len(ours) == 1
    assert ours[0]["body"] == "Voice command for Scout"
    assert ours[0]["sender_type"] == "user"

    agent_view = client.get("/api/mc/messages", headers=auth(agent_token))
    assert agent_view.status_code == 200
    agent_bodies = [m["body"] for m in agent_view.json()["items"]]
    assert "Voice command for Scout" in agent_bodies

    # Notes-only sessions never create chat messages.
    notes = _create_session(client, token)
    note_turn = client.post(
        f"{BASE}/sessions/{notes['id']}/turns",
        json={"text": "Private scratch note"},
        headers=auth(token),
    )
    assert note_turn.status_code == 201
    assert note_turn.json()["message_id"] is None
    assert "Private scratch note" not in [
        m["body"]
        for m in client.get("/api/mc/messages", headers=auth(agent_token)).json()["items"]
    ]


def test_sync_pulls_agent_replies_idempotently_and_filters_scope(client):
    admin = setup_admin(client)
    token = admin["token"]
    agent, agent_token = _setup_agent(client, token, name="Responder")
    other_agent, other_token = _setup_agent(client, token, name="OtherAgent")

    # Old message well before session start must not be imported.
    db = SessionLocal()
    try:
        old_msg = models.Message(
            agent_id=agent["id"],
            sender_type="agent",
            sender_id=agent["id"],
            body="Stale backlog message",
            created_at=utcnow() - timedelta(minutes=10),
        )
        db.add(old_msg)
        db.commit()
    finally:
        db.close()

    session = _create_session(client, token, agent_id=agent["id"])
    sid = session["id"]
    client.post(f"{BASE}/sessions/{sid}/turns", json={"text": "Hello"}, headers=auth(token))

    reply = client.post(
        "/api/mc/messages",
        json={"body": "Agent spoken reply", "agent_id": agent["id"]},
        headers=auth(agent_token),
    )
    assert reply.status_code == 201, reply.text
    reply_id = reply.json()["id"]

    other_reply = client.post(
        "/api/mc/messages",
        json={"body": "Other agent chatter", "agent_id": other_agent["id"]},
        headers=auth(other_token),
    )
    assert other_reply.status_code == 201

    # Project-scoped reply not belonging to this direct (project-less) voice thread.
    project = create_project(client, token, name="Unrelated Project")
    db = SessionLocal()
    try:
        db.add(
            models.Message(
                project_id=project["id"],
                agent_id=agent["id"],
                sender_type="agent",
                sender_id=agent["id"],
                body="Project scoped reply",
            )
        )
        db.commit()
    finally:
        db.close()

    sync1 = client.post(f"{BASE}/sessions/{sid}/sync", headers=auth(token))
    assert sync1.status_code == 200, sync1.text
    assert sync1.json()["added"] == 1
    agent_turns = [t for t in sync1.json()["turns"] if t["role"] == "agent"]
    assert len(agent_turns) == 1
    assert agent_turns[0]["text"] == "Agent spoken reply"
    assert agent_turns[0]["message_id"] == reply_id
    assert agent_turns[0]["source"] == "system"

    sync2 = client.post(f"{BASE}/sessions/{sid}/sync", headers=auth(token))
    assert sync2.status_code == 200
    assert sync2.json()["added"] == 0
    assert sync2.json()["turns"] == sync1.json()["turns"]

    notes = _create_session(client, token)
    notes_sync = client.post(f"{BASE}/sessions/{notes['id']}/sync", headers=auth(token))
    assert notes_sync.status_code == 200
    assert notes_sync.json()["added"] == 0


def test_list_filter_pagination_and_total(client):
    admin = setup_admin(client)
    token = admin["token"]
    s1 = _create_session(client, token, title="One")
    s2 = _create_session(client, token, title="Two")
    _create_session(client, token, title="Three")
    client.post(f"{BASE}/sessions/{s1['id']}/end", headers=auth(token))

    all_resp = client.get(f"{BASE}/sessions?status=all", headers=auth(token))
    assert all_resp.status_code == 200
    assert all_resp.json()["total"] == 3

    active = client.get(f"{BASE}/sessions", headers=auth(token)).json()  # default all
    assert active["total"] == 3

    active_only = client.get(f"{BASE}/sessions?status=active", headers=auth(token)).json()
    assert active_only["total"] == 2
    assert all(i["status"] == "active" for i in active_only["items"])

    ended_only = client.get(f"{BASE}/sessions?status=ended", headers=auth(token)).json()
    assert ended_only["total"] == 1
    assert ended_only["items"][0]["id"] == s1["id"]

    page1 = client.get(f"{BASE}/sessions?limit=2&offset=0", headers=auth(token)).json()
    page2 = client.get(f"{BASE}/sessions?limit=2&offset=2", headers=auth(token)).json()
    assert page1["total"] == 3 and page2["total"] == 3
    assert len(page1["items"]) == 2 and len(page2["items"]) == 1
    assert {i["id"] for i in page1["items"]}.isdisjoint({i["id"] for i in page2["items"]})
    assert s2["id"] in {i["id"] for i in page1["items"] + page2["items"]}

    for query in ("status=bogus", "limit=0", "limit=501", "offset=-1"):
        resp = client.get(f"{BASE}/sessions?{query}", headers=auth(token))
        assert resp.status_code in (400, 422), query


def test_end_session_idempotent_and_blocks_new_turns(client):
    admin = setup_admin(client)
    token = admin["token"]
    session = _create_session(client, token)
    sid = session["id"]
    client.post(f"{BASE}/sessions/{sid}/turns", json={"text": "Before end"}, headers=auth(token))

    ended1 = client.post(f"{BASE}/sessions/{sid}/end", headers=auth(token))
    assert ended1.status_code == 200
    assert ended1.json()["status"] == "ended"
    assert ended1.json()["ended_at"] is not None
    assert ended1.json()["turn_count"] == 1

    ended2 = client.post(f"{BASE}/sessions/{sid}/end", headers=auth(token))
    assert ended2.status_code == 200
    assert ended2.json()["ended_at"] == ended1.json()["ended_at"]
    assert ended2.json()["turn_count"] == 1

    blocked = client.post(
        f"{BASE}/sessions/{sid}/turns", json={"text": "After end"}, headers=auth(token)
    )
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == "Voice session has ended"


def test_owner_isolation_member_gets_404_and_cannot_list_or_mutate(client):
    admin = setup_admin(client)
    token_a = admin["token"]
    agent, _ = _setup_agent(client, token_a)
    session_a = _create_session(client, token_a, agent_id=agent["id"])
    sid = session_a["id"]
    client.post(f"{BASE}/sessions/{sid}/turns", json={"text": "Owner private"}, headers=auth(token_a))

    member = create_member(client)
    token_b = member["token"]

    assert client.get(f"{BASE}/sessions/{sid}", headers=auth(token_b)).status_code == 404
    assert (
        client.post(
            f"{BASE}/sessions/{sid}/turns", json={"text": "Intruder"}, headers=auth(token_b)
        ).status_code
        == 404
    )
    assert client.post(f"{BASE}/sessions/{sid}/sync", headers=auth(token_b)).status_code == 404
    assert client.post(f"{BASE}/sessions/{sid}/end", headers=auth(token_b)).status_code == 404
    assert client.delete(f"{BASE}/sessions/{sid}", headers=auth(token_b)).status_code == 404

    list_b = client.get(f"{BASE}/sessions?status=all", headers=auth(token_b))
    assert list_b.status_code == 200
    assert list_b.json() == {"items": [], "total": 0}

    # Owner data is unchanged and no intruder message was routed to chat.
    detail_a = client.get(f"{BASE}/sessions/{sid}", headers=auth(token_a)).json()
    assert detail_a["session"]["status"] == "active"
    assert [t["text"] for t in detail_a["turns"]] == ["Owner private"]
    assert "Intruder" not in [
        m["body"] for m in client.get("/api/mc/messages", headers=auth(token_a)).json()["items"]
    ]


@pytest.mark.parametrize("use_agent_token", [False, True])
def test_agent_tokens_and_unauthenticated_rejected_401(client, use_agent_token):
    admin = setup_admin(client)
    token = admin["token"]
    agent, agent_token = _setup_agent(client, token)
    session = _create_session(client, token, agent_id=agent["id"])
    sid = session["id"]
    headers = auth(agent_token) if use_agent_token else {}
    expected = 401

    calls = [
        client.get(f"{BASE}/capabilities", headers=headers),
        client.get(f"{BASE}/sessions", headers=headers),
        client.post(f"{BASE}/sessions", json={"agent_id": agent["id"]}, headers=headers),
        client.get(f"{BASE}/sessions/{sid}", headers=headers),
        client.post(f"{BASE}/sessions/{sid}/turns", json={"text": "hi"}, headers=headers),
        client.post(f"{BASE}/sessions/{sid}/sync", headers=headers),
        client.post(f"{BASE}/sessions/{sid}/end", headers=headers),
        client.delete(f"{BASE}/sessions/{sid}", headers=headers),
    ]
    for resp in calls:
        assert resp.status_code == expected, (resp.request.url, resp.status_code, resp.text)


def test_delete_session_cascades_turns_and_second_delete_404(client):
    admin = setup_admin(client)
    token = admin["token"]
    session = _create_session(client, token)
    sid = session["id"]
    for text in ("one", "two"):
        assert (
            client.post(
                f"{BASE}/sessions/{sid}/turns", json={"text": text}, headers=auth(token)
            ).status_code
            == 201
        )

    deleted = client.delete(f"{BASE}/sessions/{sid}", headers=auth(token))
    assert deleted.status_code == 204
    assert deleted.content in (b"", b'""') or len(deleted.content) == 0
    assert client.get(f"{BASE}/sessions/{sid}", headers=auth(token)).status_code == 404
    assert client.delete(f"{BASE}/sessions/{sid}", headers=auth(token)).status_code == 404

    db = SessionLocal()
    try:
        remaining_turns = db.scalar(
            select(func.count()).select_from(VoiceTurn).where(VoiceTurn.session_id == sid)
        )
        remaining_sessions = db.scalar(
            select(func.count()).select_from(VoiceSession).where(VoiceSession.id == sid)
        )
        assert remaining_turns == 0
        assert remaining_sessions == 0
    finally:
        db.close()


def test_database_cascade_on_owner_user_delete(client):
    admin = setup_admin(client)
    token = admin["token"]
    session = _create_session(client, token)
    db = SessionLocal()
    try:
        user = db.get(models.User, admin["user"]["id"])
        db.delete(user)
        db.commit()
        assert db.get(VoiceSession, session["id"]) is None
    finally:
        db.close()


def test_get_session_turns_bounded_to_500_with_accurate_total_count(client):
    admin = setup_admin(client)
    token = admin["token"]
    session = _create_session(client, token)
    sid = session["id"]

    db = SessionLocal()
    try:
        for i in range(505):
            db.add(
                VoiceTurn(
                    session_id=sid,
                    role="operator",
                    text=f"bulk turn {i}",
                    source="text",
                    created_at=utcnow() + timedelta(milliseconds=i),
                )
            )
        db.commit()
    finally:
        db.close()

    detail = client.get(f"{BASE}/sessions/{sid}", headers=auth(token))
    assert detail.status_code == 200
    body = detail.json()
    assert body["session"]["turn_count"] == 505
    assert len(body["turns"]) == 500

    listed = client.get(f"{BASE}/sessions", headers=auth(token)).json()
    item = next(i for i in listed["items"] if i["id"] == sid)
    assert item["turn_count"] == 505


def test_list_query_count_does_not_grow_per_session_or_turn(client):
    from sqlalchemy import event

    from app.database import get_engine

    admin = setup_admin(client)
    token = admin["token"]
    sids = [_create_session(client, token, title=f"Session {i}")["id"] for i in range(4)]
    for sid in sids:
        for j in range(3):
            client.post(f"{BASE}/sessions/{sid}/turns", json={"text": f"msg {j}"}, headers=auth(token))

    engine = get_engine()
    statements: list[str] = []

    def before_cursor_execute(conn, cursor, statement, parameters, context, executemany):
        if not statement.lstrip().upper().startswith("PRAGMA"):
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", before_cursor_execute)
    try:
        resp = client.get(f"{BASE}/sessions?status=all", headers=auth(token))
        assert resp.status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", before_cursor_execute)

    # Auth lookup + count + page query + single GROUP BY turn count query (no per-row N+1).
    assert resp.json()["total"] == 4
    assert all(i["turn_count"] == 3 for i in resp.json()["items"])
    assert len(statements) <= 6, statements


def test_project_scoped_session_routes_message_with_project_id(client):
    admin = setup_admin(client)
    token = admin["token"]
    agent, agent_token = _setup_agent(client, token)
    project = create_project(client, token, name="Apollo Voice")

    session = _create_session(client, token, agent_id=agent["id"], project_id=project["id"])
    resp = client.post(
        f"{BASE}/sessions/{session['id']}/turns",
        json={"text": "Project scoped voice instruction", "source": "speech"},
        headers=auth(token),
    )
    assert resp.status_code == 201
    msg_id = resp.json()["message_id"]
    assert msg_id is not None

    messages = client.get(
        f"/api/mc/messages?project_id={project['id']}", headers=auth(token)
    ).json()["items"]
    ours = [m for m in messages if m["id"] == msg_id]
    assert len(ours) == 1
    assert ours[0]["project_id"] == project["id"]
    assert ours[0]["agent_id"] == agent["id"]

    # Agent must also receive the project-scoped message when authorized in that project.
    agent_view = client.get("/api/mc/messages", headers=auth(agent_token))
    assert agent_view.status_code == 200


def test_agent_set_null_preserves_voice_session_and_turns_become_notes(client):
    admin = setup_admin(client)
    token = admin["token"]
    agent, _ = _setup_agent(client, token)
    session = _create_session(client, token, agent_id=agent["id"])
    sid = session["id"]
    client.post(f"{BASE}/sessions/{sid}/turns", json={"text": "Before agent deletion"}, headers=auth(token))

    db = SessionLocal()
    try:
        row = db.get(models.Agent, agent["id"])
        db.delete(row)
        db.commit()
    finally:
        db.close()

    detail = client.get(f"{BASE}/sessions/{sid}", headers=auth(token))
    assert detail.status_code == 200
    assert detail.json()["session"]["agent_id"] is None
    assert len(detail.json()["turns"]) == 1

    after = client.post(
        f"{BASE}/sessions/{sid}/turns", json={"text": "Notes after agent removal"}, headers=auth(token)
    )
    assert after.status_code == 201
    assert after.json()["message_id"] is None
    assert after.json()["role"] == "operator"


def test_voice_audit_records_created_without_tokens_or_message_bodies(client):
    admin = setup_admin(client)
    token = admin["token"]
    secret_body = "SuperSecretVoiceBodyPhraseXYZ"
    session = _create_session(client, token, title="Audit check")
    sid = session["id"]
    client.post(f"{BASE}/sessions/{sid}/turns", json={"text": secret_body}, headers=auth(token))
    client.post(f"{BASE}/sessions/{sid}/end", headers=auth(token))

    db = SessionLocal()
    try:
        events_rows = db.scalars(
            select(models.AuditEvent).where(models.AuditEvent.action.like("voice.%"))
        ).all()
        actions = {row.action for row in events_rows}
        assert {"voice.session.created", "voice.turn.created", "voice.session.ended"} <= actions
        serialized = " ".join(f"{row.summary} {row.event_metadata}" for row in events_rows)
        assert token not in serialized
        assert secret_body not in serialized
    finally:
        db.close()
