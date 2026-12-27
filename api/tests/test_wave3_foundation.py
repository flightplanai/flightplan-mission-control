"""Wave-3 shared foundation tests (event bus, task guards and pause checks)."""
from __future__ import annotations

import pytest
from fastapi import HTTPException

from app import models, services, services_dispatch, services_guards, services_event_bus
from app.database import SessionLocal


_REGISTERED_FNS = []


@pytest.fixture(autouse=True)
def clean_registries():
    _REGISTERED_FNS.clear()
    yield
    for kind, fn in _REGISTERED_FNS:
        if kind == "guard":
            services_guards.unregister_task_create_guard(fn)
        elif kind == "pause":
            services_guards.unregister_project_pause_check(fn)
        elif kind == "event":
            services_event_bus.unregister_event_listener(fn)
    _REGISTERED_FNS.clear()


def _mk_project(db, name="Guarded Project"):
    p = models.Project(name=name, slug=name.lower().replace(" ", "-") + "-" + __import__("uuid").uuid4().hex[:6])
    db.add(p)
    db.commit()
    return p


def test_event_bus_isolates_listener_errors_and_delivers_to_others():
    seen = []

    def bad_listener(event_type, payload):
        raise RuntimeError("boom")

    def good_listener(event_type, payload):
        seen.append((event_type, payload.get("reason")))

    services_event_bus.register_event_listener(bad_listener); _REGISTERED_FNS.append(("event", bad_listener))
    services_event_bus.register_event_listener(good_listener); _REGISTERED_FNS.append(("event", good_listener))
    services_event_bus.register_event_listener(good_listener)
    n = services_event_bus.publish_event("budget.exceeded", {"reason": "cap hit"})
    assert n >= 1  # other module listeners may also be subscribed; count proves bad_listener isolated
    assert seen == [("budget.exceeded", "cap hit")]
    assert "timestamp" in payload_keys()


def payload_keys():
    captured = {}
    def cap(_et, pl):
        captured.update(pl)
    services_event_bus.register_event_listener(cap); _REGISTERED_FNS.append(("event", cap))
    services_event_bus.publish_event("x")
    return captured


def test_task_create_guard_can_block_or_override_status():
    from app.deps import Principal
    db = SessionLocal()
    try:
        p = _mk_project(db)
        principal = Principal(kind="user", id="u1", display_name="Admin", role="admin")

        g1 = lambda db, pid, aid: {"status_value": "review", "priority": "high"}
        services_guards.register_task_create_guard(g1); _REGISTERED_FNS.append(("guard", g1))
        t = services.create_task_record(db, principal, project_id=p.id, title="Held by policy")
        db.commit()
        assert t.status == "review"
        assert t.priority == "high"

        def block(db, pid, aid):
            raise HTTPException(status_code=429, detail="budget paused")
        services_guards.register_task_create_guard(block); _REGISTERED_FNS.append(("guard", block))
        with pytest.raises(HTTPException) as ei:
            services.create_task_record(db, principal, project_id=p.id, title="Blocked by cap")
        assert ei.value.status_code == 429
        db.rollback()
    finally:
        db.close()


def test_project_pause_check_is_isolated_and_non_blocking_on_error():
    db = SessionLocal()
    try:
        p = _mk_project(db, "Pause Project")
        p_bad = lambda db, pid: 1 / 0
        services_guards.register_project_pause_check(p_bad); _REGISTERED_FNS.append(("pause", p_bad))
        assert services_guards.is_project_paused(db, p.id) is False
        p_ok = lambda db, pid: pid == p.id
        services_guards.register_project_pause_check(p_ok); _REGISTERED_FNS.append(("pause", p_ok))
        assert services_guards.is_project_paused(db, p.id) is True
    finally:
        db.close()
