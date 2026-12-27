"""Test configuration: temp SQLite database and a fresh schema per test."""

from __future__ import annotations

import os
import tempfile

_TMP_DIR = tempfile.mkdtemp(prefix="fmc-api-tests-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP_DIR}/test.sqlite3"
os.environ["FMC_DATA_DIR"] = _TMP_DIR
os.environ["FMC_CORS_ORIGINS"] = "http://localhost:3100,http://127.0.0.1:3100"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import Base, get_engine  # noqa: E402
from app.main import app  # noqa: E402
from app.security_middleware import RATE_LIMITER  # noqa: E402


@pytest.fixture(autouse=True)
def _fresh_database():
    from app import events

    with events.hub._lock:
        events.hub._subscribers.clear()
    RATE_LIMITER.reset()
    engine = get_engine()
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield
    with events.hub._lock:
        events.hub._subscribers.clear()


@pytest.fixture()
def client(_fresh_database):
    with TestClient(app) as test_client:
        yield test_client
