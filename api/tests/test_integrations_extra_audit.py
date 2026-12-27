"""Extra audit regression tests for Mission Control integrations.

All external HTTP, S3 and Docker calls are mocked — no network is used.
"""

import asyncio
import json
import os
import sys
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import pytest  # noqa: E402
from fastapi import HTTPException  # noqa: E402

from test_integrations_common import *  # noqa: F401,F403,E402
from test_integrations_common import make_s3_config, patch_json  # noqa: E402
from api.app.integrations import docker_driver, http_client, probes, storage  # noqa: E402
from api.app.integrations.router import _read_multipart_upload  # noqa: E402


class FakeS3Client:
    def __init__(self):
        self.puts = []
        self.deletes = []

    def put_object(self, Bucket, Key, Body, ContentType=None):
        self.puts.append({"Bucket": Bucket, "Key": Key, "Body": Body, "ContentType": ContentType})

    def list_objects_v2(self, Bucket, Prefix=None, MaxKeys=None):
        return {"Contents": []}

    def delete_object(self, Bucket, Key):
        self.deletes.append({"Bucket": Bucket, "Key": Key})

    def get_object(self, Bucket, Key):
        return {"Body": SimpleNamespace(read=lambda: b"data", close=lambda: None)}


def _multipart_body(boundary: str, filename: str, data: bytes) -> bytes:
    return (
        (
            "--%s\r\n"
            'Content-Disposition: form-data; name="file"; filename="%s"\r\n'
            "Content-Type: application/octet-stream\r\n\r\n" % (boundary, filename)
        ).encode("utf-8")
        + data
        + ("\r\n--%s--\r\n" % boundary).encode("utf-8")
    )


def test_s3_upload_prefix_query_param_overrides_config_and_blocks_traversal(client, monkeypatch):
    make_s3_config(client, driver="s3_compatible", prefix="configured-prefix/")
    fake = FakeS3Client()
    monkeypatch.setattr(storage, "make_s3_client", lambda full: fake)

    resp = client.post(
        "/api/mc/files?prefix=" + "%2Fteam%2F..%2Frun-42%2F",
        files={"file": ("artifact.bin", b"payload-bytes", "application/octet-stream")},
    )
    assert resp.status_code == 201, resp.text
    assert len(fake.puts) == 1
    key = fake.puts[0]["Key"]
    assert key.startswith("team/run-42/")
    assert ".." not in key.split("/")
    assert key.endswith("/artifact.bin")
    assert "configured-prefix" not in key

    fallback = client.post(
        "/api/mc/files",
        files={"file": ("plain.txt", b"default-prefix", "text/plain")},
    )
    assert fallback.status_code == 201
    assert fake.puts[1]["Key"].startswith("configured-prefix/")


def test_s3_flightplan_driver_accepts_endpoint_credentials_and_tests_ok(client, monkeypatch):
    """S3 driver=flightplan uses S3-compatible endpoint + credentials (README + CONTRACTS)."""
    patch_json(
        client,
        "flightplan",
        {"enabled": True, "api_key": "fp-inference-key-1", "base_url": "https://flightplan.example"},
    )
    resp = patch_json(
        client,
        "s3",
        {
            "enabled": True,
            "driver": "flightplan",
            "endpoint": "https://s3.flightplan.example",
            "region": "us-east-1",
            "bucket": "fp-artifacts",
            "access_key": "FP-ACCESS-KEY",
            "secret_key": "FP-SECRET-KEY",
            "prefix": "mc/",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["configured"] is True, body
    assert "FP-SECRET-KEY" not in resp.text
    assert "FP-ACCESS-KEY" not in body.get("config", {})

    fake = FakeS3Client()
    monkeypatch.setattr(storage, "make_s3_client", lambda full: fake)
    test = client.post("/api/mc/integrations/s3/test")
    assert test.status_code == 200
    assert test.json()["ok"] is True, test.json()
    assert "FP-SECRET-KEY" not in test.text
    assert fake.deletes and fake.deletes[0]["Bucket"] == "fp-artifacts"


def test_multipart_fallback_size_limit_measures_file_not_envelope():
    boundary = "----auditFallbackBoundary"
    content_type = "multipart/form-data; boundary=%s" % boundary
    exact = b"a" * 128
    raw_exact = _multipart_body(boundary, "exact.bin", exact)
    assert len(raw_exact) > 128  # envelope overhead is significant

    class FakeRequest:
        def __init__(self, body):
            self._body = body

        async def form(self):
            raise ValueError("python-multipart disabled")

        async def body(self):
            return self._body

    filename, _ctype, data = asyncio.run(_read_multipart_upload(FakeRequest(raw_exact), 128, content_type))
    assert filename == "exact.bin"
    assert data == exact

    oversized = _multipart_body(boundary, "big.bin", b"b" * 129)
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(_read_multipart_upload(FakeRequest(oversized), 128, content_type))
    assert exc_info.value.status_code == 413


def test_local_models_probe_never_duplicates_models_suffix(client, monkeypatch):
    seen_urls = []

    def fake_request(method, url, headers=None, timeout=None):
        seen_urls.append(url)
        return SimpleNamespace(status_code=200, json=lambda: {"data": [{"id": "m1"}]})

    monkeypatch.setattr(http_client, "request", fake_request)

    assert probes.probe_local_models({"base_url": "http://localhost:11434/v1/models"}, {})["ok"] is True
    assert probes.probe_local_models({"base_url": "http://localhost:11434/v1/models/"}, {})["ok"] is True
    assert probes.probe_local_models({"base_url": "http://localhost:11434/v1/"}, {})["ok"] is True
    assert probes.probe_local_models({"base_url": "http://localhost:11434"}, {})["ok"] is True
    assert seen_urls == [
        "http://localhost:11434/v1/models",
        "http://localhost:11434/v1/models",
        "http://localhost:11434/v1/models",
        "http://localhost:11434/models",
    ]


def test_agentic_hosting_local_max_agents_cap_enforced(client, monkeypatch):
    assert patch_json(client, "hosting", {"enabled": True, "driver": "local_docker"}).status_code == 200
    assert patch_json(
        client,
        "agentic_hosting",
        {"enabled": True, "driver": "local_docker", "max_agents": 2},
    ).status_code == 200

    monkeypatch.setattr(docker_driver, "docker_status", lambda timeout=4.0: (True, "ok"))
    monkeypatch.setattr(docker_driver, "require_docker", lambda: None)

    calls = []

    def fake_run(args, timeout=10.0):
        calls.append(list(args))
        if args[0] == "ps":
            lines = [
                json.dumps({"ID": "c1", "State": "running"}),
                json.dumps({"ID": "c2", "State": "running"}),
                json.dumps({"ID": "c3", "State": "exited"}),
            ]
            return SimpleNamespace(returncode=0, stdout="\n".join(lines), stderr="")
        if args[0] == "run":
            return SimpleNamespace(returncode=0, stdout="new-container-id\n", stderr="")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(docker_driver, "run_docker", fake_run)

    capped = client.post(
        "/api/mc/hosting/instances?type=agentic_hosting",
        json={"name": "agent-capped", "image": "python:3.12-slim"},
    )
    assert capped.status_code == 409, capped.text
    assert "limit" in capped.json()["detail"].lower()
    assert not any(call[0] == "run" for call in calls)

    # Non-agentic hosting is not bound by the agentic_hosting cap.
    allowed_hosting = client.post(
        "/api/mc/hosting/instances?type=hosting",
        json={"name": "worker-container", "image": "python:3.12-slim"},
    )
    assert allowed_hosting.status_code == 201, allowed_hosting.text

    # Raising the saved cap allows the agent instance.
    patch_json(client, "agentic_hosting", {"max_agents": 3})
    calls.clear()
    allowed_agent = client.post(
        "/api/mc/hosting/instances?type=agentic_hosting",
        json={"name": "agent-two", "image": "python:3.12-slim"},
    )
    assert allowed_agent.status_code == 201, allowed_agent.text


def test_hosting_type_query_controls_delete_driver_and_rejects_bad_type(client, monkeypatch):
    assert patch_json(client, "hosting", {"enabled": True, "driver": "local_docker"}).status_code == 200
    assert patch_json(
        client,
        "agentic_hosting",
        {"enabled": True, "driver": "flightplan", "flightplan_base_url": "https://fp.example", "flightplan_token": "fp-host-tok"},
    ).status_code == 200

    monkeypatch.setattr(docker_driver, "require_docker", lambda: None)
    docker_calls = []
    http_calls = []

    def fake_docker(args, timeout=10.0):
        docker_calls.append(list(args))
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    def fake_http(method, url, **kwargs):
        http_calls.append((method, url))
        return SimpleNamespace(status_code=204, content=b"", json=lambda: None, headers={})

    monkeypatch.setattr(docker_driver, "run_docker", fake_docker)
    monkeypatch.setattr(http_client, "request", fake_http)

    local_del = client.delete("/api/mc/hosting/instances/container-abc?type=hosting")
    assert local_del.status_code == 204, local_del.text
    assert docker_calls == [["rm", "-f", "container-abc"]]
    assert http_calls == []

    bad_type = client.delete("/api/mc/hosting/instances/i1?type=not-a-type")
    assert bad_type.status_code == 400
    assert docker_calls == [["rm", "-f", "container-abc"]]


def test_hosting_validators_reject_trailing_newlines():
    from api.app.integrations import hosting
    from api.app.integrations.errors import ConfigValidationError

    with pytest.raises(ConfigValidationError):
        hosting._validate_env({"BAD\n": "value"})
    with pytest.raises(ConfigValidationError):
        hosting._validate_command("ls\n")
    assert hosting._NAME_RE.fullmatch("agent\n") is None
    assert hosting._INSTANCE_ID_RE.fullmatch("cid-1\n") is None


def test_secret_fields_write_only_and_disabled_remote_s3_never_called(client, monkeypatch):
    secret = "super-secret-s3-value-987"
    patch_json(
        client,
        "s3",
        {
            "enabled": False,
            "driver": "minio",
            "endpoint": "https://minio.invalid",
            "bucket": "b",
            "access_key": "AKIA-XYZ",
            "secret_key": secret,
        },
    )
    listed = client.get("/api/mc/integrations")
    detail = client.get("/api/mc/integrations/s3")
    for text in (listed.text, detail.text):
        assert secret not in text
        assert "AKIA-XYZ" not in text

    def forbidden_client(full):
        raise AssertionError("make_s3_client must not be called for a disabled integration")

    monkeypatch.setattr(storage, "make_s3_client", forbidden_client)
    upload = client.post("/api/mc/files", content=b"fallback-local", headers={"x-filename": "note.txt"})
    assert upload.status_code == 201
    assert upload.json()["driver"] == "local"
