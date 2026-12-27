"""Integration test endpoints + hosting APIs, all offline via mocks."""

import os
import sys
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import httpx  # noqa: E402
import pytest  # noqa: E402

from test_integrations_common import *  # noqa: F401,F403,E402
from test_integrations_common import (  # noqa: E402
    FakeHttp,
    fake_response,
    make_s3_config,
    patch_json,
)


FLIGHTPLAN_SECRET = "fp-probe-secret-abc"
LOCAL_MODEL_SECRET = "lm-probe-secret-xyz"
HOSTING_TOKEN = "fp-hosting-token-secret"


# ---------------------------------------------------------------------------
# flightplan test endpoint
# ---------------------------------------------------------------------------


def test_flightplan_test_unconfigured(client):
    response = client.post("/api/mc/integrations/flightplan/test")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is False
    assert "api_key" in body["message"]
    view = client.get("/api/mc/integrations/flightplan").json()
    assert view["last_checked_at"] is not None
    assert view["last_test"]["ok"] is False
    assert view["status"] == "disabled"  # still disabled, but last test recorded
    assert view["configured"] is False


def test_flightplan_test_success_persists_and_never_leaks(client, monkeypatch):
    patch_json(
        client,
        "flightplan",
        {
            "enabled": True,
            "api_key": FLIGHTPLAN_SECRET,
            "base_url": "https://flightplan.example",
        },
    )
    fake = FakeHttp([fake_response(200, json={"status": "ok"})])
    monkeypatch.setattr(http_client, "request", fake)

    response = client.post("/api/mc/integrations/flightplan/test")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["type"] == "flightplan"
    assert body["checked_at"]
    assert body["message"]
    assert FLIGHTPLAN_SECRET not in response.text
    assert len(fake.calls) == 1
    call = fake.calls[0]
    assert call["method"] == "GET"
    assert call["url"] == "https://flightplan.example/api/health"
    assert call["headers"]["Authorization"] == "Bearer %s" % FLIGHTPLAN_SECRET
    assert call["timeout"] is not None and call["timeout"] <= 10

    view = client.get("/api/mc/integrations/flightplan").json()
    assert view["status"] == "ok"
    assert view["last_checked_at"] == body["checked_at"]
    assert view["last_test"]["ok"] is True
    assert view["message"] == body["message"]


def test_flightplan_test_falls_back_to_models_on_404(client, monkeypatch):
    patch_json(
        client,
        "flightplan",
        {"enabled": True, "api_key": FLIGHTPLAN_SECRET, "base_url": "https://flightplan.example/"},
    )
    fake = FakeHttp(
        [
            fake_response(404, json={"detail": "not found"}),
            fake_response(200, json={"data": [{"id": "model-1"}]}),
        ]
    )
    monkeypatch.setattr(http_client, "request", fake)

    body = client.post("/api/mc/integrations/flightplan/test").json()
    assert body["ok"] is True
    assert [call["url"] for call in fake.calls] == [
        "https://flightplan.example/api/health",
        "https://flightplan.example/v1/models",
    ]
    assert body["details"]["endpoint"] == "/v1/models"


def test_flightplan_test_http_error_marks_status_error(client, monkeypatch):
    patch_json(
        client,
        "flightplan",
        {"enabled": True, "api_key": FLIGHTPLAN_SECRET, "base_url": "https://flightplan.example"},
    )
    fake = FakeHttp([fake_response(500, text="upstream exploded")])
    monkeypatch.setattr(http_client, "request", fake)

    response = client.post("/api/mc/integrations/flightplan/test")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is False
    assert "500" in body["message"]
    assert FLIGHTPLAN_SECRET not in response.text
    assert "upstream exploded" not in response.text

    view = client.get("/api/mc/integrations/flightplan").json()
    assert view["status"] == "error"
    assert view["last_test"]["ok"] is False
    assert view["last_checked_at"] is not None


@pytest.mark.parametrize(
    "exception",
    [httpx.ReadTimeout("timed out"), httpx.ConnectError("refused")],
)
def test_flightplan_test_timeout_and_connection_errors(client, monkeypatch, exception):
    patch_json(
        client,
        "flightplan",
        {"enabled": True, "api_key": FLIGHTPLAN_SECRET, "base_url": "https://flightplan.example"},
    )
    fake = FakeHttp([exception])
    monkeypatch.setattr(http_client, "request", fake)

    response = client.post("/api/mc/integrations/flightplan/test")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is False
    assert body["message"]
    assert FLIGHTPLAN_SECRET not in response.text
    assert client.get("/api/mc/integrations/flightplan").json()["status"] == "error"


def test_patch_clears_previous_test_status(client, monkeypatch):
    patch_json(
        client,
        "flightplan",
        {"enabled": True, "api_key": FLIGHTPLAN_SECRET, "base_url": "https://flightplan.example"},
    )
    monkeypatch.setattr(
        http_client, "request", FakeHttp([fake_response(500, text="fail")])
    )
    client.post("/api/mc/integrations/flightplan/test")
    assert client.get("/api/mc/integrations/flightplan").json()["status"] == "error"

    patch_json(client, "flightplan", {"default_model": "new-model"})
    view = client.get("/api/mc/integrations/flightplan").json()
    assert view["last_checked_at"] is None
    assert view["last_test"] is None
    assert view["status"] == "ok"


# ---------------------------------------------------------------------------
# local_models test endpoint
# ---------------------------------------------------------------------------


def test_local_models_test_unconfigured(client):
    body = client.post("/api/mc/integrations/local_models/test").json()
    assert body["ok"] is False
    assert "base_url" in body["message"]


def test_local_models_test_probes_models_endpoint(client, monkeypatch):
    patch_json(
        client,
        "local_models",
        {
            "enabled": True,
            "provider": "openai_compatible",
            "base_url": "http://localhost:11434/v1",
            "api_key": LOCAL_MODEL_SECRET,
        },
    )
    fake = FakeHttp(
        [fake_response(200, json={"object": "list", "data": [{"id": "a"}, {"id": "b"}]})]
    )
    monkeypatch.setattr(http_client, "request", fake)

    response = client.post("/api/mc/integrations/local_models/test")
    body = response.json()
    assert body["ok"] is True
    assert body["details"]["model_count"] == 2
    assert body["details"]["provider"] == "openai_compatible"
    assert LOCAL_MODEL_SECRET not in response.text
    call = fake.calls[0]
    assert call["method"] == "GET"
    assert call["url"] == "http://localhost:11434/v1/models"
    assert call["headers"]["Authorization"] == "Bearer %s" % LOCAL_MODEL_SECRET
    assert call["timeout"] is not None and call["timeout"] <= 10
    assert client.get("/api/mc/integrations/local_models").json()["status"] == "ok"


def test_local_models_test_without_key_has_no_authorization_header(client, monkeypatch):
    patch_json(
        client,
        "local_models",
        {"enabled": True, "provider": "ollama", "base_url": "http://localhost:11434"},
    )
    fake = FakeHttp([fake_response(200, json={"models": []})])
    monkeypatch.setattr(http_client, "request", fake)
    body = client.post("/api/mc/integrations/local_models/test").json()
    assert body["ok"] is True
    assert fake.calls[0]["url"] == "http://localhost:11434/models"
    assert "Authorization" not in fake.calls[0]["headers"]


def test_local_models_test_failure_and_timeout(client, monkeypatch):
    patch_json(
        client,
        "local_models",
        {"enabled": True, "base_url": "http://localhost:11434/v1"},
    )
    monkeypatch.setattr(
        http_client, "request", FakeHttp([fake_response(503, text="unavailable")])
    )
    body = client.post("/api/mc/integrations/local_models/test").json()
    assert body["ok"] is False
    assert "503" in body["message"]
    assert client.get("/api/mc/integrations/local_models").json()["status"] == "error"

    monkeypatch.setattr(
        http_client, "request", FakeHttp([httpx.ConnectTimeout("slow")])
    )
    body = client.post("/api/mc/integrations/local_models/test").json()
    assert body["ok"] is False
    assert "timed out" in body["message"].lower()


# ---------------------------------------------------------------------------
# s3 test endpoint
# ---------------------------------------------------------------------------


def test_s3_local_test_ok_and_leaves_no_probe_file(client, data_dir):
    patch_json(client, "s3", {"enabled": True, "driver": "local"})
    response = client.post("/api/mc/integrations/s3/test")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["details"]["driver"] == "local"
    files_dir = data_dir / "files"
    assert files_dir.exists()
    assert list(files_dir.iterdir()) == []


def test_s3_local_test_reports_unwritable_storage(client, data_dir, monkeypatch):
    patch_json(client, "s3", {"enabled": True, "driver": "local"})

    # A regular file where the files directory should be makes mkdir fail.
    data_dir.mkdir(parents=True, exist_ok=True)
    blocker = data_dir / "blocked"
    blocker.write_bytes(b"not a directory")
    monkeypatch.setattr(store, "files_dir", lambda: blocker)
    body = client.post("/api/mc/integrations/s3/test").json()
    assert body["ok"] is False
    assert "not writable" in body["message"].lower()


def test_s3_remote_test_put_list_delete(client, monkeypatch):
    make_s3_config(client, prefix="artifacts/")
    calls = []
    captured = {}

    class FakeClient:
        def put_object(self, **kwargs):
            calls.append(("put", kwargs))

        def list_objects_v2(self, **kwargs):
            calls.append(("list", kwargs))
            return {"Contents": []}

        def delete_object(self, **kwargs):
            calls.append(("delete", kwargs))

    def factory(full_cfg):
        captured.update(full_cfg)
        return FakeClient()

    monkeypatch.setattr(storage, "make_s3_client", factory)
    response = client.post("/api/mc/integrations/s3/test")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["details"]["driver"] == "minio"
    assert body["details"]["bucket"] == "fmc-bucket"
    assert "TEST-SECRET-KEY" not in response.text
    assert "AKIA-TEST-ACCESS" not in response.text
    assert captured["secret_key"] == "TEST-SECRET-KEY"
    assert [call[0] for call in calls] == ["put", "list", "delete"]
    put_key = calls[0][1]["Key"]
    assert put_key.startswith("artifacts/.fmc-test/")
    assert put_key.endswith(".txt")
    assert calls[0][1]["Bucket"] == "fmc-bucket"
    assert calls[0][1]["Body"] == b"fmc-s3-test"
    assert calls[1][1]["Prefix"] == "artifacts/.fmc-test/"
    assert calls[2][1]["Key"] == put_key


def test_s3_remote_test_missing_boto3(client, monkeypatch):
    make_s3_config(client)
    monkeypatch.setattr(storage, "_load_boto3", lambda: (None, None))
    response = client.post("/api/mc/integrations/s3/test")
    body = response.json()
    assert body["ok"] is False
    assert "boto3" in body["message"]
    assert "TEST-SECRET-KEY" not in response.text
    assert client.get("/api/mc/integrations/s3").json()["status"] == "error"


def test_s3_remote_test_error_is_sanitized(client, monkeypatch):
    make_s3_config(client)

    class BrokenClient:
        def put_object(self, **kwargs):
            raise RuntimeError("auth failed for TEST-SECRET-KEY")

    monkeypatch.setattr(storage, "make_s3_client", lambda full_cfg: BrokenClient())
    response = client.post("/api/mc/integrations/s3/test")
    body = response.json()
    assert body["ok"] is False
    assert body["message"].startswith("S3 storage test failed:")
    assert "RuntimeError" in body["message"]
    assert "TEST-SECRET-KEY" not in response.text


def test_s3_remote_test_incomplete_config(client):
    patch_json(
        client,
        "s3",
        {"enabled": True, "driver": "s3_compatible", "endpoint": "https://s3.example.test"},
    )
    body = client.post("/api/mc/integrations/s3/test").json()
    assert body["ok"] is False
    assert "bucket" in body["message"]


# ---------------------------------------------------------------------------
# hosting / agentic_hosting test endpoints
# ---------------------------------------------------------------------------


def test_hosting_local_docker_unavailable(client, monkeypatch):
    patch_json(client, "hosting", {"enabled": True, "driver": "local_docker"})
    monkeypatch.setattr(
        docker_driver, "docker_status", lambda timeout=4.0: (False, "Docker is not available on this host.")
    )
    body = client.post("/api/mc/integrations/hosting/test").json()
    assert body["ok"] is False
    assert "Docker" in body["message"]
    assert body["details"]["driver"] == "local_docker"
    view = client.get("/api/mc/integrations/hosting").json()
    assert view["status"] == "error"
    assert view["last_test"]["ok"] is False


def test_hosting_local_docker_available(client, monkeypatch):
    patch_json(client, "agentic_hosting", {"enabled": True, "driver": "local_docker"})
    monkeypatch.setattr(docker_driver, "docker_status", lambda timeout=4.0: (True, "Docker is available."))
    body = client.post("/api/mc/integrations/agentic_hosting/test").json()
    assert body["ok"] is True
    assert "Docker" in body["message"]


def test_hosting_flightplan_test_success(client, monkeypatch):
    patch_json(
        client,
        "hosting",
        {
            "enabled": True,
            "driver": "flightplan",
            "flightplan_base_url": "https://fp.example",
            "flightplan_token": HOSTING_TOKEN,
        },
    )
    fake = FakeHttp([fake_response(200, json={"ok": True})])
    monkeypatch.setattr(http_client, "request", fake)
    response = client.post("/api/mc/integrations/hosting/test")
    body = response.json()
    assert body["ok"] is True
    assert HOSTING_TOKEN not in response.text
    assert body["details"]["driver"] == "flightplan"
    assert fake.calls[0]["url"] == "https://fp.example/api/health"
    assert fake.calls[0]["headers"]["Authorization"] == "Bearer %s" % HOSTING_TOKEN


def test_agentic_hosting_flightplan_missing_token(client):
    patch_json(
        client,
        "agentic_hosting",
        {
            "enabled": True,
            "driver": "flightplan",
            "flightplan_base_url": "https://fp.example",
        },
    )
    body = client.post("/api/mc/integrations/agentic_hosting/test").json()
    assert body["ok"] is False
    assert "flightplan_token" in body["message"]


# ---------------------------------------------------------------------------
# hosting products / instances: local_docker
# ---------------------------------------------------------------------------


def _enable_local_hosting(client, integration="hosting"):
    response = patch_json(client, integration, {"enabled": True, "driver": "local_docker"})
    assert response.status_code == 200


def test_hosting_disabled_returns_503(client):
    for path in ("/api/mc/hosting/products", "/api/mc/hosting/instances"):
        response = client.get(path)
        assert response.status_code == 503
        assert "disabled" in response.json()["detail"].lower()
    post = client.post("/api/mc/hosting/instances", json={"image": "nginx:latest"})
    assert post.status_code == 503
    delete = client.delete("/api/mc/hosting/instances/abc123")
    assert delete.status_code == 503


def test_hosting_products_local_docker_without_docker(client, monkeypatch):
    _enable_local_hosting(client)
    monkeypatch.setattr(
        docker_driver, "docker_status", lambda timeout=4.0: (False, "Docker is not available on this host.")
    )
    response = client.get("/api/mc/hosting/products")
    assert response.status_code == 200
    body = response.json()
    assert body["driver"] == "local_docker"
    assert body["available"] is False
    assert "Docker" in body["message"]
    assert body["total"] == len(body["items"])
    assert body["total"] >= 1
    assert {item["id"] for item in body["items"]} >= {"agent-runtime", "custom-image"}
    for item in body["items"]:
        assert item["driver"] == "local_docker"
        assert item["integration"] == "hosting"
        assert item["name"]


def test_hosting_instances_unavailable_without_docker(client, monkeypatch):
    _enable_local_hosting(client)
    monkeypatch.setattr(
        docker_driver, "docker_status", lambda timeout=4.0: (False, "Docker is not available on this host.")
    )
    listing = client.get("/api/mc/hosting/instances")
    assert listing.status_code == 503
    assert "Docker" in listing.json()["detail"]
    create = client.post("/api/mc/hosting/instances", json={"image": "nginx:latest"})
    assert create.status_code == 503
    delete = client.delete("/api/mc/hosting/instances/abc123")
    assert delete.status_code == 503


def test_hosting_local_docker_instances_with_fake_runner(client, monkeypatch):
    _enable_local_hosting(client)
    monkeypatch.setattr(docker_driver, "docker_status", lambda timeout=4.0: (True, "Docker is available."))
    calls = []

    def fake_run(args, timeout=10.0):
        calls.append((list(args), timeout))
        if args[:2] == ["ps", "-a"]:
            return SimpleNamespace(
                returncode=0,
                stdout=(
                    '{"ID":"abc123def456","Names":"demo-agent","Image":"python:3.12-slim",'
                    '"State":"running","Status":"Up 2 minutes","Labels":"fmc.product=agent-runtime"}\n'
                    '{"ID":"998877665544","Names":"orphan","Image":"nginx:latest",'
                    '"State":"exited","Status":"Exited (0) 1 hour ago","Labels":""}\n'
                ),
                stderr="",
            )
        if args[0] == "run":
            return SimpleNamespace(returncode=0, stdout="newcontainer123\n", stderr="")
        if args[0] == "rm":
            return SimpleNamespace(returncode=0, stdout="abc123def456\n", stderr="")
        raise AssertionError("unexpected docker args: %r" % (args,))

    monkeypatch.setattr(docker_driver, "run_docker", fake_run)

    listing = client.get("/api/mc/hosting/instances")
    assert listing.status_code == 200
    body = listing.json()
    assert body["driver"] == "local_docker"
    assert body["total"] == 2
    first = body["items"][0]
    assert first["id"] == "abc123def456"
    assert first["name"] == "demo-agent"
    assert first["status"] == "running"
    assert first["product_id"] == "agent-runtime"
    assert first["driver"] == "local_docker"
    assert body["items"][1]["product_id"] is None

    created = client.post(
        "/api/mc/hosting/instances",
        json={"product_id": "agent-runtime", "name": "my-agent", "env": {"FOO": "bar"}},
    )
    assert created.status_code == 201, created.text
    instance = created.json()
    assert instance["id"] == "newcontainer123"
    assert instance["name"] == "my-agent"
    assert instance["image"] == "python:3.12-slim"
    assert instance["driver"] == "local_docker"
    run_call = [call for call in calls if call[0][0] == "run"][-1]
    assert run_call[0][:2] == ["run", "-d"]
    assert run_call[0][-1] == "python:3.12-slim"
    assert "--name" in run_call[0] and "my-agent" in run_call[0]
    assert "fmc.product=agent-runtime" in run_call[0]
    assert "FOO=bar" in run_call[0]

    deleted = client.delete("/api/mc/hosting/instances/abc123def456")
    assert deleted.status_code == 204
    assert calls[-1][0] == ["rm", "-f", "abc123def456"]


def test_hosting_local_docker_create_validation_and_errors(client, monkeypatch):
    _enable_local_hosting(client)
    monkeypatch.setattr(docker_driver, "docker_status", lambda timeout=4.0: (True, "Docker is available."))

    def fake_run(args, timeout=10.0):
        if args[0] == "run":
            joined = " ".join(args)
            if "super-secret-value" in joined:
                return SimpleNamespace(returncode=1, stdout="", stderr="Error: invalid reference\n")
            return SimpleNamespace(returncode=0, stdout="cid-nginx-1\n", stderr="")
        return SimpleNamespace(returncode=1, stdout="", stderr="Error response from daemon: No such container: missing\n")

    monkeypatch.setattr(docker_driver, "run_docker", fake_run)

    # Missing image/product with no default image.
    assert client.post("/api/mc/hosting/instances", json={}).status_code == 400
    assert client.post("/api/mc/hosting/instances", json={"product_id": "custom-image"}).status_code == 400
    # Injection-ish inputs rejected before Docker is called.
    assert client.post("/api/mc/hosting/instances", json={"image": "--privileged"}).status_code == 400
    assert client.post("/api/mc/hosting/instances", json={"image": "nginx:latest", "name": "-bad"}).status_code == 400
    assert client.post("/api/mc/hosting/instances", json={"image": "nginx:latest", "env": {"BAD-NAME": "x"}}).status_code == 400
    assert client.post("/api/mc/hosting/instances", json={"image": "nginx:latest", "command": "ls -la"}).status_code == 400
    assert client.post("/api/mc/hosting/instances", json=["not", "object"]).status_code == 400

    add_arg = client.post("/api/mc/hosting/instances", json={"image": "nginx:latest"})
    assert add_arg.status_code == 201
    assert add_arg.json()["image"] == "nginx:latest"

    # Docker run failure maps to 502 and doesn't leak env values.
    failing = client.post(
        "/api/mc/hosting/instances",
        json={"image": "nginx:latest", "env": {"SECRET": "super-secret-value"}},
    )
    assert failing.status_code == 502
    assert "invalid reference" in failing.json()["detail"]
    assert "super-secret-value" not in failing.text

    missing = client.delete("/api/mc/hosting/instances/missing")
    assert missing.status_code == 404
    bad_id = client.delete("/api/mc/hosting/instances/..%2Fbad")
    assert bad_id.status_code in (400, 404)


def test_hosting_local_docker_runner_unavailable_maps_to_503(client, monkeypatch):
    _enable_local_hosting(client)
    monkeypatch.setattr(docker_driver, "docker_status", lambda timeout=4.0: (True, "Docker is available."))

    def raise_unavailable(args, timeout=10.0):
        raise docker_driver.DockerUnavailable("Local Docker hosting is unavailable: Docker timed out.")

    monkeypatch.setattr(docker_driver, "run_docker", raise_unavailable)
    response = client.get("/api/mc/hosting/instances")
    assert response.status_code == 503
    assert "unavailable" in response.json()["detail"].lower()


def test_docker_status_detects_absent_binary(monkeypatch):
    monkeypatch.setattr(docker_driver, "docker_executable", lambda: None)
    available, message = docker_driver.docker_status()
    assert available is False
    assert "not available" in message.lower()


def test_docker_status_handles_timeout(monkeypatch):
    import subprocess

    monkeypatch.setattr(docker_driver, "docker_executable", lambda: "/usr/bin/docker")

    def raise_timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired(cmd="docker info", timeout=4)

    monkeypatch.setattr(subprocess, "run", raise_timeout)
    available, message = docker_driver.docker_status()
    assert available is False
    assert "time" in message.lower()


def test_docker_status_handles_daemon_error(monkeypatch):
    import subprocess

    monkeypatch.setattr(docker_driver, "docker_executable", lambda: "/usr/bin/docker")
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *args, **kwargs: SimpleNamespace(returncode=1, stdout="", stderr="daemon down"),
    )
    available, message = docker_driver.docker_status()
    assert available is False
    assert "not reachable" in message.lower()


# ---------------------------------------------------------------------------
# hosting products / instances: FlightPlan driver (mocked httpx)
# ---------------------------------------------------------------------------


def _enable_flightplan_hosting(client, integration="hosting", **extra):
    payload = {
        "enabled": True,
        "driver": "flightplan",
        "flightplan_base_url": "https://fp.example",
        "flightplan_token": HOSTING_TOKEN,
    }
    payload.update(extra)
    response = patch_json(client, integration, payload)
    assert response.status_code == 200, response.text


def test_hosting_flightplan_products(client, monkeypatch):
    _enable_flightplan_hosting(client)
    fake = FakeHttp(
        [fake_response(200, json={"items": [{"id": "p1", "name": "Product One"}], "total": 1})]
    )
    monkeypatch.setattr(http_client, "request", fake)

    response = client.get("/api/mc/hosting/products")
    assert response.status_code == 200
    body = response.json()
    assert body["driver"] == "flightplan"
    assert body["total"] == 1
    assert body["items"][0]["id"] == "p1"
    assert body["items"][0]["driver"] == "flightplan"
    assert HOSTING_TOKEN not in response.text
    call = fake.calls[0]
    assert call["method"] == "GET"
    assert call["url"] == "https://fp.example/api/hosting/products"
    assert call["headers"]["Authorization"] == "Bearer %s" % HOSTING_TOKEN
    assert call["timeout"] is not None and call["timeout"] <= 15


def test_hosting_flightplan_instances_crud(client, monkeypatch):
    _enable_flightplan_hosting(client, "agentic_hosting")
    fake = FakeHttp(
        [
            fake_response(200, json={"instances": [{"id": "i1", "state": "running"}]}),
            fake_response(200, json={"id": "i2", "state": "starting"}),
            fake_response(204),
        ]
    )
    monkeypatch.setattr(http_client, "request", fake)

    listing = client.get("/api/mc/hosting/instances")
    assert listing.status_code == 200
    assert listing.json()["driver"] == "flightplan"
    assert listing.json()["items"][0]["id"] == "i1"
    assert listing.json()["items"][0]["driver"] == "flightplan"

    created = client.post(
        "/api/mc/hosting/instances",
        json={"product_id": "p1", "name": "agent-1", "env": {"A": "b"}},
    )
    assert created.status_code == 201, created.text
    assert created.json()["id"] == "i2"
    assert created.json()["driver"] == "flightplan"
    assert fake.calls[1]["method"] == "POST"
    assert fake.calls[1]["url"] == "https://fp.example/api/hosting/instances"
    assert fake.calls[1]["json"] == {
        "product_id": "p1",
        "name": "agent-1",
        "env": {"A": "b"},
    }
    assert fake.calls[1]["headers"]["Authorization"] == "Bearer %s" % HOSTING_TOKEN

    deleted = client.delete("/api/mc/hosting/instances/i2")
    assert deleted.status_code == 204
    assert fake.calls[2]["method"] == "DELETE"
    assert fake.calls[2]["url"] == "https://fp.example/api/hosting/instances/i2"


def test_hosting_flightplan_upstream_errors(client, monkeypatch):
    _enable_flightplan_hosting(client)

    monkeypatch.setattr(http_client, "request", FakeHttp([fake_response(500, text="boom")]))
    response = client.get("/api/mc/hosting/products")
    assert response.status_code == 502
    assert "500" in response.json()["detail"]
    assert HOSTING_TOKEN not in response.text
    assert "boom" not in response.text

    monkeypatch.setattr(http_client, "request", FakeHttp([httpx.ConnectTimeout("slow")]))
    response = client.get("/api/mc/hosting/instances")
    assert response.status_code == 504
    assert "timed out" in response.json()["detail"].lower()
    assert HOSTING_TOKEN not in response.text

    monkeypatch.setattr(http_client, "request", FakeHttp([httpx.ConnectError("refused")]))
    response = client.get("/api/mc/hosting/products")
    assert response.status_code == 502
    assert "ConnectError" in response.json()["detail"]

    monkeypatch.setattr(http_client, "request", FakeHttp([fake_response(200, text="not json")]))
    response = client.get("/api/mc/hosting/products")
    assert response.status_code == 502
    assert "invalid" in response.json()["detail"].lower()


def test_hosting_flightplan_not_configured_returns_503(client):
    patch_json(client, "hosting", {"enabled": True, "driver": "flightplan"})
    response = client.get("/api/mc/hosting/products")
    assert response.status_code == 503
    assert "flightplan" in response.json()["detail"].lower()


def test_hosting_type_query_selects_integration(client, monkeypatch):
    _enable_local_hosting(client, "hosting")
    _enable_flightplan_hosting(client, "agentic_hosting")
    monkeypatch.setattr(docker_driver, "docker_status", lambda timeout=4.0: (True, "Docker is available."))
    fake = FakeHttp([fake_response(200, json={"items": [{"id": "fp-product"}]})])
    monkeypatch.setattr(http_client, "request", fake)

    default = client.get("/api/mc/hosting/products")
    assert default.status_code == 200
    assert default.json()["driver"] == "flightplan"
    assert default.json()["integration"] == "agentic_hosting"

    local = client.get("/api/mc/hosting/products?type=hosting")
    assert local.status_code == 200
    assert local.json()["driver"] == "local_docker"
    assert local.json()["integration"] == "hosting"

    invalid = client.get("/api/mc/hosting/products?type=other")
    assert invalid.status_code == 400
    assert "type" in invalid.json()["detail"].lower()


def test_hosting_prefers_enabled_integration_when_default_disabled(client, monkeypatch):
    _enable_local_hosting(client, "hosting")
    monkeypatch.setattr(docker_driver, "docker_status", lambda timeout=4.0: (True, "Docker is available."))
    response = client.get("/api/mc/hosting/products")
    assert response.status_code == 200
    assert response.json()["integration"] == "hosting"
    assert response.json()["driver"] == "local_docker"


def test_hosting_auth_required(anon_client):
    assert anon_client.get("/api/mc/hosting/products").status_code == 401
    assert anon_client.get("/api/mc/hosting/instances").status_code == 401
    assert anon_client.post("/api/mc/hosting/instances", json={}).status_code == 401
    assert anon_client.delete("/api/mc/hosting/instances/abc").status_code == 401
