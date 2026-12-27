"""Config storage, secrecy, preservation, validation and auth tests."""

import json
import os
import stat
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest  # noqa: E402

from test_integrations_common import *  # noqa: F401,F403,E402
from test_integrations_common import patch_json  # noqa: E402


SECRET = "fp-super-secret-key-123"


def test_list_integrations_defaults(client):
    response = client.get("/api/mc/integrations")
    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 5
    assert len(body["items"]) == 5
    by_type = {item["type"]: item for item in body["items"]}
    assert [item["type"] for item in body["items"]] == [
        "flightplan",
        "local_models",
        "s3",
        "hosting",
        "agentic_hosting",
    ]
    for item in body["items"]:
        assert item["enabled"] is False
        assert item["status"] == "disabled"
        assert item["message"]
        assert isinstance(item["fields"], list)
        assert item["last_checked_at"] is None
        for field in item["fields"]:
            if field["secret"]:
                assert field["configured"] is False
                assert "value" not in field
    assert by_type["flightplan"]["config"]["base_url"] == "https://flightplan.ai"
    assert by_type["s3"]["config"]["driver"] == "local"
    assert by_type["s3"]["config"]["region"] == "us-east-1"
    assert by_type["local_models"]["config"]["provider"] == "openai_compatible"
    assert by_type["agentic_hosting"]["config"]["max_agents"] == 4


def test_get_unknown_type_404(client):
    response = client.get("/api/mc/integrations/not-a-type")
    assert response.status_code == 404
    assert "detail" in response.json()


def test_patch_secret_write_only_and_file_permissions(client, data_dir):
    response = patch_json(
        client,
        "flightplan",
        {
            "enabled": True,
            "api_key": SECRET,
            "base_url": "https://flightplan.example",
            "default_model": "gpt-x",
        },
    )
    assert response.status_code == 200
    assert SECRET not in response.text
    view = response.json()
    assert view["enabled"] is True
    assert view["configured"] is True
    assert view["status"] == "ok"
    assert view["secrets_configured"]["api_key"] is True
    assert "api_key" not in view["config"]
    field = next(item for item in view["fields"] if item["name"] == "api_key")
    assert field["secret"] is True
    assert field["configured"] is True
    assert "value" not in field
    assert view["config"]["base_url"] == "https://flightplan.example"
    assert view["config"]["default_model"] == "gpt-x"

    got = client.get("/api/mc/integrations/flightplan")
    assert got.status_code == 200
    assert SECRET not in got.text
    assert got.json()["configured"] is True

    listed = client.get("/api/mc/integrations")
    assert SECRET not in listed.text

    path = data_dir / "integrations.json"
    assert path.exists()
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    stored = json.loads(path.read_text(encoding="utf-8"))
    assert stored["integrations"]["flightplan"]["secrets"]["api_key"] == SECRET
    # Non-secret config never contains the secret.
    assert "api_key" not in stored["integrations"]["flightplan"]["config"]


def test_patch_preserves_secret_on_empty_or_omitted(client, data_dir):
    assert patch_json(client, "flightplan", {"enabled": True, "api_key": SECRET}).status_code == 200

    empty = patch_json(client, "flightplan", {"api_key": "", "default_model": "m2"})
    assert empty.status_code == 200
    assert SECRET not in empty.text
    body = empty.json()
    assert body["configured"] is True
    assert body["secrets_configured"]["api_key"] is True
    assert body["config"]["default_model"] == "m2"

    omitted = patch_json(client, "flightplan", {"base_url": "https://other.example"})
    assert omitted.status_code == 200
    assert omitted.json()["secrets_configured"]["api_key"] is True
    assert omitted.json()["configured"] is True

    stored = json.loads((data_dir / "integrations.json").read_text(encoding="utf-8"))
    assert stored["integrations"]["flightplan"]["secrets"]["api_key"] == SECRET
    assert stored["integrations"]["flightplan"]["config"]["default_model"] == "m2"


def test_clear_secret_list_preserves_other_secrets(client, data_dir):
    patch_json(
        client,
        "flightplan",
        {
            "enabled": True,
            "api_key": SECRET,
            "account_token": "acct-secret-456",
            "agent_token": "agent-secret-789",
        },
    )

    cleared = patch_json(client, "flightplan", {"clear_secret": ["api_key"]})
    assert cleared.status_code == 200
    body = cleared.json()
    assert body["configured"] is False
    assert body["status"] == "unconfigured"
    assert body["secrets_configured"] == {
        "api_key": False,
        "account_token": True,
        "agent_token": True,
    }
    text = (data_dir / "integrations.json").read_text(encoding="utf-8")
    assert SECRET not in text
    assert "acct-secret-456" in text
    assert "agent-secret-789" in text


def test_clear_secret_string_and_object_and_true(client, data_dir):
    patch_json(
        client,
        "flightplan",
        {
            "enabled": True,
            "api_key": SECRET,
            "account_token": "acct-secret-456",
            "agent_token": "agent-secret-789",
        },
    )
    cleared = patch_json(client, "flightplan", {"clear_secret": "account_token"})
    assert cleared.status_code == 200
    assert cleared.json()["secrets_configured"]["account_token"] is False
    assert cleared.json()["secrets_configured"]["api_key"] is True

    cleared = patch_json(client, "flightplan", {"clear_secret": {"agent_token": True, "api_key": False}})
    assert cleared.status_code == 200
    assert cleared.json()["secrets_configured"]["agent_token"] is False
    assert cleared.json()["secrets_configured"]["api_key"] is True

    cleared = patch_json(client, "flightplan", {"clear_secret": True})
    assert cleared.status_code == 200
    assert cleared.json()["secrets_configured"] == {
        "api_key": False,
        "account_token": False,
        "agent_token": False,
    }
    text = (data_dir / "integrations.json").read_text(encoding="utf-8")
    assert SECRET not in text
    assert "acct-secret-456" not in text
    assert "agent-secret-789" not in text


def test_clear_secret_validation(client):
    bad_field = patch_json(client, "flightplan", {"clear_secret": ["base_url"]})
    assert bad_field.status_code == 400
    assert "clear_secret" in bad_field.json()["detail"]

    unknown = patch_json(client, "flightplan", {"clear_secret": ["nope"]})
    assert unknown.status_code == 400

    wrong_shape = patch_json(client, "flightplan", {"clear_secret": 123})
    assert wrong_shape.status_code == 400

    conflict = patch_json(
        client, "flightplan", {"api_key": SECRET, "clear_secret": ["api_key"]}
    )
    assert conflict.status_code == 400
    assert "clear" in conflict.json()["detail"].lower()


@pytest.mark.parametrize(
    "payload",
    [
        {"unknown_field": 1},
        {"enabled": "yes"},
        {"enabled": 1},
        {"api_key": 123},
        {"api_key": "bad\nkey"},
        {"base_url": "not-a-url"},
        {"base_url": "ftp://example.com"},
        {"base_url": "https://user:pass@example.com"},
        {"default_model": ["x"]},
    ],
)
def test_flightplan_validation_errors(client, payload):
    response = patch_json(client, "flightplan", payload)
    assert response.status_code == 400
    assert response.json()["detail"]


def test_enum_and_number_validation(client):
    assert patch_json(client, "s3", {"driver": "gcs"}).status_code == 400
    assert patch_json(client, "local_models", {"provider": "unknown"}).status_code == 400
    assert patch_json(client, "hosting", {"driver": "nomad"}).status_code == 400
    assert patch_json(client, "agentic_hosting", {"max_agents": 0}).status_code == 400
    assert patch_json(client, "agentic_hosting", {"max_agents": 101}).status_code == 400
    assert patch_json(client, "agentic_hosting", {"max_agents": "abc"}).status_code == 400
    assert patch_json(client, "agentic_hosting", {"max_agents": True}).status_code == 400

    good = patch_json(client, "agentic_hosting", {"max_agents": "8", "enabled": True})
    assert good.status_code == 200
    assert good.json()["config"]["max_agents"] == 8
    assert isinstance(good.json()["config"]["max_agents"], int)


def test_patch_body_shape_errors(client):
    assert client.patch("/api/mc/integrations/flightplan", content=b"{}", headers={"content-type": "application/json"}).status_code == 200
    assert (
        client.patch(
            "/api/mc/integrations/flightplan",
            content=b"{not json",
            headers={"content-type": "application/json"},
        ).status_code
        == 400
    )
    assert (
        client.patch(
            "/api/mc/integrations/flightplan",
            json=["not", "an", "object"],
        ).status_code
        == 400
    )
    assert client.patch("/api/mc/integrations/nope", json={}).status_code == 404
    assert client.post("/api/mc/integrations/nope/test").status_code == 404


def test_s3_secret_fields_write_only(client):
    response = patch_json(
        client,
        "s3",
        {
            "enabled": True,
            "driver": "minio",
            "endpoint": "https://s3.example.test",
            "bucket": "fmc-bucket",
            "access_key": "AKIA-TEST-ACCESS",
            "secret_key": "TEST-SECRET-KEY",
            "prefix": "artifacts",
        },
    )
    assert response.status_code == 200
    assert "AKIA-TEST-ACCESS" not in response.text
    assert "TEST-SECRET-KEY" not in response.text
    body = response.json()
    assert body["configured"] is True
    assert body["secrets_configured"] == {
        "access_key": True,
        "secret_key": True,
    }
    assert "access_key" not in body["config"]
    assert "secret_key" not in body["config"]

    got = client.get("/api/mc/integrations/s3")
    assert "AKIA-TEST-ACCESS" not in got.text
    assert "TEST-SECRET-KEY" not in got.text
    assert got.json()["configured"] is True

    # Empty secret keeps both; clearing one makes it unconfigured.
    kept = patch_json(client, "s3", {"secret_key": "", "region": "eu-west-1"})
    assert kept.json()["secrets_configured"]["secret_key"] is True
    assert kept.json()["config"]["region"] == "eu-west-1"
    cleared = patch_json(client, "s3", {"clear_secret": "secret_key"})
    assert cleared.json()["configured"] is False
    assert cleared.json()["status"] == "unconfigured"
    assert cleared.json()["missing_fields"] == ["secret_key"]


def test_s3_local_driver_requires_no_secrets(client):
    response = patch_json(client, "s3", {"enabled": True, "driver": "local"})
    assert response.status_code == 200
    body = response.json()
    assert body["configured"] is True
    assert body["status"] == "ok"


def test_local_models_unconfigured_and_configured(client):
    unconfigured = patch_json(client, "local_models", {"enabled": True})
    assert unconfigured.status_code == 200
    assert unconfigured.json()["configured"] is False
    assert unconfigured.json()["status"] == "unconfigured"
    assert unconfigured.json()["missing_fields"] == ["base_url"]

    configured = patch_json(
        client,
        "local_models",
        {
            "enabled": True,
            "provider": "ollama",
            "base_url": "http://host.docker.internal:11434/v1",
            "default_model": "llama3",
        },
    )
    body = configured.json()
    assert body["configured"] is True
    assert body["config"]["provider"] == "ollama"
    assert body["config"]["base_url"] == "http://host.docker.internal:11434/v1"


def test_auth_required_without_override(anon_client):
    assert anon_client.get("/api/mc/integrations").status_code == 401
    assert anon_client.get("/api/mc/integrations/flightplan").status_code == 401
    assert anon_client.patch("/api/mc/integrations/flightplan", json={}).status_code == 401
    assert anon_client.post("/api/mc/integrations/flightplan/test").status_code == 401
    assert anon_client.get("/api/mc/files").status_code == 401
    assert anon_client.post("/api/mc/files", content=b"x").status_code == 401
    assert anon_client.get("/api/mc/files/some-id/download").status_code == 401
    assert anon_client.delete("/api/mc/files/some-id").status_code == 401
    assert anon_client.get("/api/mc/hosting/products").status_code == 401
    assert anon_client.get("/api/mc/hosting/instances").status_code == 401
    assert anon_client.post("/api/mc/hosting/instances", json={}).status_code == 401
    assert anon_client.delete("/api/mc/hosting/instances/abc").status_code == 401


def test_auth_override_is_used(app, client):
    # The fixture overrides get_current_user; requests pass with a fake user.
    assert client.get("/api/mc/integrations").status_code == 200
    assert len(app.dependency_overrides) == 1


def test_corrupt_store_file_recovers_without_crashing(client, data_dir, monkeypatch):
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "integrations.json").write_text("{broken json", encoding="utf-8")
    response = client.get("/api/mc/integrations")
    assert response.status_code == 200
    assert response.json()["total"] == 5
    assert (data_dir / "integrations.json.corrupt").exists()


def test_register_hook_mounts_all_route_groups():
    from fastapi import FastAPI
    from api.app.integrations.router import register

    application = FastAPI()
    register(application)
    paths = set(application.openapi()["paths"].keys())
    assert "/api/mc/integrations" in paths
    assert "/api/mc/integrations/{integration_type}" in paths
    assert "/api/mc/integrations/{integration_type}/test" in paths
    assert "/api/mc/files" in paths
    assert "/api/mc/files/{file_id}/download" in paths
    assert "/api/mc/files/{file_id}" in paths
    assert "/api/mc/hosting/products" in paths
    assert "/api/mc/hosting/instances" in paths
    assert "/api/mc/hosting/instances/{instance_id}" in paths
