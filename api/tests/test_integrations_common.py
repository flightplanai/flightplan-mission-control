"""Shared fixtures for the integration worker's tests (not api-core's)."""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from api.app.integrations import (  # noqa: E402
    docker_driver,
    errors,
    hosting,
    http_client,
    probes,
    router as router_module,
    service,
    storage,
    store,
)
from api.app.integrations.router import get_current_user, router  # noqa: E402

FAKE_USER = {
    "id": "user-1",
    "email": "tester@example.com",
    "name": "Tester",
    "role": "admin",
}


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    path = tmp_path / "data"
    monkeypatch.setenv("FMC_DATA_DIR", str(path))
    monkeypatch.delenv("FMC_MAX_UPLOAD_BYTES", raising=False)
    return path


@pytest.fixture
def app(data_dir):
    application = FastAPI()
    application.include_router(router)
    application.dependency_overrides[get_current_user] = lambda: dict(FAKE_USER)
    return application


@pytest.fixture
def client(app):
    return TestClient(app)


@pytest.fixture
def anon_client(data_dir):
    application = FastAPI()
    application.include_router(router)
    return TestClient(application)


def patch_json(client, integration_type, payload):
    return client.patch("/api/mc/integrations/%s" % integration_type, json=payload)


def make_s3_config(client, **overrides):
    payload = {
        "enabled": True,
        "driver": "minio",
        "endpoint": "https://s3.example.test",
        "region": "us-east-1",
        "bucket": "fmc-bucket",
        "access_key": "AKIA-TEST-ACCESS",
        "secret_key": "TEST-SECRET-KEY",
        "prefix": "artifacts",
    }
    payload.update(overrides)
    response = patch_json(client, "s3", payload)
    assert response.status_code == 200, response.text
    return response


class FakeHttp:
    """Callable replacement for http_client.request."""

    def __init__(self, responses):
        self._responses = list(responses) if isinstance(responses, list) else [responses]
        self.calls = []

    def __call__(self, method, url, headers=None, params=None, json=None, content=None, timeout=None):
        self.calls.append(
            {
                "method": method,
                "url": url,
                "headers": dict(headers or {}),
                "params": params,
                "json": json,
                "content": content,
                "timeout": timeout,
            }
        )
        if not self._responses:
            raise AssertionError("FakeHttp ran out of responses for %s %s" % (method, url))
        item = self._responses.pop(0) if len(self._responses) > 1 else self._responses[0]
        if isinstance(item, Exception):
            raise item
        return item


def fake_response(status=200, **kwargs):
    return httpx.Response(status, **kwargs)
