import json
import sys

import httpx
import pytest
import respx

from fmc_agent import __version__ as agent_version
from fmc_agent.store import file_mode, write_private_json
from fmc_cli import __version__ as cli_version
from fmc_cli.main import build_parser, main

API = "http://localhost:4100"


def _write_cli_config(home, **data):
    path = home / ".config" / "fmc" / "config.json"
    payload = {"api_url": API}
    payload.update(data)
    write_private_json(path, payload)
    return path


def _read_agent_config(home):
    path = home / ".config" / "fmc" / "agent.json"
    return path, json.loads(path.read_text())


# -- argument parsing ---------------------------------------------------------

def test_parser_init_defaults():
    args = build_parser().parse_args(["init"])
    assert args.command == "init"
    assert args.api_url is None
    assert args.force is False
    assert args.func.__name__ == "cmd_init"


def test_parser_login_flags():
    args = build_parser().parse_args(["login", "--email", "a@b.c", "--password", "pw", "--api-url", "http://x:4100"])
    assert args.email == "a@b.c"
    assert args.password == "pw"
    assert args.api_url == "http://x:4100"
    assert args.func.__name__ == "cmd_login"


def test_parser_agent_enroll_flags():
    args = build_parser().parse_args(
        [
            "agent",
            "enroll",
            "--name",
            "worker-1",
            "--role",
            "builder",
            "--description",
            "does things",
            "--project-id",
            "p1",
            "--project-id",
            "p2",
            "--scopes",
            "tasks:read,messages:write",
            "--label",
            "worker-token",
            "--handler",
            "echo",
            "--token",
            "admin-token",
            "--output",
            "/tmp/agent.json",
            "--json",
        ]
    )
    assert args.command == "agent"
    assert args.agent_command == "enroll"
    assert args.name == "worker-1"
    assert args.project_id == ["p1", "p2"]
    assert args.scopes == "tasks:read,messages:write"
    assert args.label == "worker-token"
    assert args.handler == "echo"
    assert args.output == "/tmp/agent.json"
    assert args.json is True
    assert args.func.__name__ == "cmd_agent_enroll"


def test_parser_agent_enroll_rejects_invalid_handler():
    with pytest.raises(SystemExit) as info:
        build_parser().parse_args(["agent", "enroll", "--name", "x", "--handler", "shell"])
    assert info.value.code == 2


def test_parser_agent_run_flags():
    args = build_parser().parse_args(
        ["agent", "run", "--config", "agent.json", "--once", "--handler", "noop", "--log-level", "DEBUG"]
    )
    assert args.agent_command == "run"
    assert args.config == "agent.json"
    assert args.once is True
    assert args.handler == "noop"
    assert args.log_level == "DEBUG"
    assert args.func.__name__ == "cmd_agent_run"


def test_parser_mcp_serve_flags():
    args = build_parser().parse_args(["mcp", "serve", "--timeout", "12.5", "--token", "t"])
    assert args.mcp_command == "serve"
    assert args.timeout == 12.5
    assert args.token == "t"
    assert args.func.__name__ == "cmd_mcp_serve"


@pytest.mark.parametrize("integration_type", ["flightplan", "local_models", "s3", "hosting", "agentic_hosting"])
def test_parser_integration_test_types(integration_type):
    args = build_parser().parse_args(["integration", "test", integration_type, "--json"])
    assert args.type == integration_type
    assert args.json is True
    assert args.func.__name__ == "cmd_integration_test"


@pytest.mark.parametrize(
    "argv",
    [["integration", "test", "bogus"], ["integration"], ["integration", "test"], ["mcp"], ["agent"], ["nope"]],
)
def test_parser_rejects_invalid_usage(argv):
    with pytest.raises(SystemExit) as info:
        build_parser().parse_args(argv)
    assert info.value.code == 2


def test_version_flag(capsys):
    with pytest.raises(SystemExit) as info:
        main(["--version"], env={})
    assert info.value.code == 0
    assert ("fmc %s" % cli_version) in capsys.readouterr().out


# -- fmc login ----------------------------------------------------------------

@respx.mock
def test_login_stores_token_and_is_0600(home, capsys):
    route = respx.post(API + "/api/auth/login").mock(
        return_value=httpx.Response(
            200,
            json={
                "token": "user-session-token-abc",
                "user": {"id": "u1", "email": "admin@example.com", "name": "Admin", "role": "admin"},
            },
        )
    )
    code = main(["login", "--email", "admin@example.com", "--password", "s3cret"], env={})
    assert code == 0
    assert route.called
    request = route.calls[0].request
    assert json.loads(request.content) == {"email": "admin@example.com", "password": "s3cret"}
    assert "authorization" not in request.headers
    out = capsys.readouterr().out
    assert "Logged in as Admin <admin@example.com> (admin)" in out
    assert "user-session-token-abc" not in out
    path = home / ".config" / "fmc" / "config.json"
    assert file_mode(path) == 0o600
    assert file_mode(path.parent) == 0o700
    assert json.loads(path.read_text()) == {
        "api_url": API,
        "token": "user-session-token-abc",
        "email": "admin@example.com",
    }


@respx.mock
def test_login_invalid_credentials_returns_1_and_stores_nothing(home, capsys):
    respx.post(API + "/api/auth/login").mock(
        return_value=httpx.Response(401, json={"detail": "invalid email or password"})
    )
    code = main(["login", "--email", "a@b.c", "--password", "wrong"], env={})
    assert code == 1
    assert "login failed: invalid email or password" in capsys.readouterr().err
    assert not (home / ".config" / "fmc" / "config.json").exists()


@respx.mock
def test_login_connection_error_returns_1(home, capsys):
    respx.post(API + "/api/auth/login").mock(side_effect=httpx.ConnectError("refused"))
    code = main(["login", "--email", "a@b.c", "--password", "pw"], env={})
    assert code == 1
    err = capsys.readouterr().err
    assert "login failed:" in err
    assert "cannot reach Mission Control API at http://localhost:4100" in err
    assert "ConnectError" in err


@respx.mock
def test_login_server_error_returns_1(home, capsys):
    respx.post(API + "/api/auth/login").mock(return_value=httpx.Response(500, json={"detail": "db down"}))
    code = main(["login", "--email", "a@b.c", "--password", "pw"], env={})
    assert code == 1
    err = capsys.readouterr().err
    assert "login failed:" in err and "HTTP 500" in err and "db down" in err


@respx.mock
def test_login_response_without_token_returns_1(home, capsys):
    respx.post(API + "/api/auth/login").mock(return_value=httpx.Response(200, json={"user": {"email": "a@b.c"}}))
    code = main(["login", "--email", "a@b.c", "--password", "pw"], env={})
    assert code == 1
    assert "did not include a token" in capsys.readouterr().err


def test_login_missing_credentials_non_interactive(capsys):
    assert main(["login"], env={}) == 1
    assert "email is required" in capsys.readouterr().err
    assert main(["login", "--email", "a@b.c"], env={}) == 1
    assert "password is required" in capsys.readouterr().err


@respx.mock
def test_login_uses_env_password_and_api_url_override(home):
    route = respx.post("http://api.example:4100/api/auth/login").mock(
        return_value=httpx.Response(200, json={"token": "tok-1", "user": {"email": "e@x.io", "name": "E", "role": "member"}})
    )
    env = {"FMC_PASSWORD": "env-pw", "FMC_API_URL": "http://api.example:4100"}
    code = main(["login", "--email", "e@x.io"], env=env)
    assert code == 0
    assert route.called
    saved = json.loads((home / ".config" / "fmc" / "config.json").read_text())
    assert saved["api_url"] == "http://api.example:4100"
    assert saved["token"] == "tok-1"


@respx.mock
def test_login_keeps_custom_config_fields_and_path(home, tmp_path):
    custom = tmp_path / "custom.json"
    write_private_json(custom, {"api_url": "http://cfg.example:4100", "agent_config": "/tmp/custom-agent.json"})
    route = respx.post("http://cfg.example:4100/api/auth/login").mock(
        return_value=httpx.Response(200, json={"token": "tok-2", "user": {"email": "a@b.c"}})
    )
    code = main(["login", "--config", str(custom), "--email", "a@b.c", "--password", "pw"], env={})
    assert code == 0
    assert route.called
    saved = json.loads(custom.read_text())
    assert saved == {"api_url": "http://cfg.example:4100", "agent_config": "/tmp/custom-agent.json", "token": "tok-2", "email": "a@b.c"}
    assert not (home / ".config" / "fmc" / "config.json").exists()


# -- fmc agent enroll ---------------------------------------------------------

def _enroll_routes(agent_id="agent-uuid-1", token="fmc_agent_secret_abcd", agent_payload=None):
    agent = agent_payload or {"id": agent_id, "name": "worker-1", "role": "builder", "status": "never_connected"}
    create = respx.post(API + "/api/mc/agents").mock(return_value=httpx.Response(201, json=agent))
    token_route = respx.post(API + "/api/mc/agents/%s/tokens" % agent_id).mock(
        return_value=httpx.Response(
            201, json={"id": "tok-1", "label": "fmc-cli", "token": token, "token_last_four": token[-4:]}
        )
    )
    return create, token_route


@respx.mock
def test_agent_enroll_creates_agent_and_stores_token_0600(home, capsys):
    create, token_route = _enroll_routes()
    code = main(
        ["agent", "enroll", "--name", "worker-1", "--role", "builder", "--project-id", "p1", "--token", "admin-token-xyz"],
        env={},
    )
    assert code == 0
    create_request = create.calls[0].request
    assert create_request.headers["authorization"] == "Bearer admin-token-xyz"
    assert json.loads(create_request.content) == {"name": "worker-1", "role": "builder", "project_ids": ["p1"]}
    token_request = token_route.calls[0].request
    assert token_request.headers["authorization"] == "Bearer admin-token-xyz"
    assert json.loads(token_request.content) == {
        "label": "fmc-cli",
        "scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write", "approvals:request"],
    }

    out = capsys.readouterr().out
    assert "Enrolled agent 'worker-1' (agent-uuid-1)." in out
    assert "fmc_agent_secret_abcd" not in out
    path, data = _read_agent_config(home)
    assert file_mode(path) == 0o600
    assert file_mode(path.parent) == 0o700
    assert data["token"] == "fmc_agent_secret_abcd"
    assert data["agent_id"] == "agent-uuid-1"
    assert data["agent_name"] == "worker-1"
    assert data["api_url"] == API
    assert data["role"] == "builder"
    assert data["handler"] == {"type": "echo"}
    assert data["token_last_four"] == "abcd"
    assert data["enrolled_at"].endswith("Z")
    assert str(path) in out
    assert "fmc agent run --config %s" % path in out


@respx.mock
def test_agent_enroll_uses_stored_login_token_and_api_url(home):
    _write_cli_config(home, token="stored-user-token", api_url="http://stored.example:4100")
    create = respx.post("http://stored.example:4100/api/mc/agents").mock(
        return_value=httpx.Response(201, json={"id": "agent-2", "name": "w2"})
    )
    token_route = respx.post("http://stored.example:4100/api/mc/agents/agent-2/tokens").mock(
        return_value=httpx.Response(201, json={"id": "tok-2", "token": "fmc_stored_route_9876"})
    )
    code = main(["agent", "enroll", "--name", "w2"], env={})
    assert code == 0
    assert create.calls[0].request.headers["authorization"] == "Bearer stored-user-token"
    assert token_route.called
    _path, data = _read_agent_config(home)
    assert data["api_url"] == "http://stored.example:4100"
    assert data["token"] == "fmc_stored_route_9876"


@respx.mock
def test_agent_enroll_requires_login(home, capsys):
    create = respx.post(API + "/api/mc/agents").mock(return_value=httpx.Response(201, json={"id": "a"}))
    code = main(["agent", "enroll", "--name", "w"], env={})
    assert code == 1
    assert "not logged in" in capsys.readouterr().err
    assert not create.called
    assert not (home / ".config" / "fmc" / "agent.json").exists()


@respx.mock
def test_agent_enroll_requires_name_for_new_agent(home, capsys):
    create = respx.post(API + "/api/mc/agents").mock(return_value=httpx.Response(201, json={"id": "a"}))
    code = main(["agent", "enroll", "--token", "admin-token"], env={})
    assert code == 2
    assert "--name is required" in capsys.readouterr().err
    assert not create.called


@respx.mock
def test_agent_enroll_existing_agent_id_skips_agent_creation(home, capsys):
    create = respx.post(API + "/api/mc/agents").mock(return_value=httpx.Response(201, json={"id": "should-not-happen"}))
    respx.get(API + "/api/mc/agents/agent-existing").mock(
        return_value=httpx.Response(200, json={"id": "agent-existing", "name": "existing-agent", "role": "ops"})
    )
    token_route = respx.post(API + "/api/mc/agents/agent-existing/tokens").mock(
        return_value=httpx.Response(201, json={"id": "tok-3", "token": "fmc_existing_secret_5555"})
    )
    code = main(["agent", "enroll", "--agent-id", "agent-existing", "--token", "admin-token"], env={})
    assert code == 0
    assert not create.called
    assert token_route.called
    out = capsys.readouterr().out
    assert "Using existing agent 'existing-agent' (agent-existing)" in out
    assert "fmc_existing_secret_5555" not in out
    _path, data = _read_agent_config(home)
    assert data["agent_id"] == "agent-existing"
    assert data["agent_name"] == "existing-agent"
    assert data["role"] == "ops"


@respx.mock
def test_agent_enroll_conflict_reuses_existing_agent_by_name(home, capsys):
    respx.post(API + "/api/mc/agents").mock(return_value=httpx.Response(409, json={"detail": "agent already exists"}))
    respx.get(API + "/api/mc/agents").mock(
        return_value=httpx.Response(
            200, json={"items": [{"id": "agent-other", "name": "x"}, {"id": "agent-existing-2", "name": "worker-1"}], "total": 2}
        )
    )
    token_route = respx.post(API + "/api/mc/agents/agent-existing-2/tokens").mock(
        return_value=httpx.Response(201, json={"id": "tok-4", "token": "fmc_reused_secret_4444"})
    )
    code = main(["agent", "enroll", "--name", "worker-1", "--token", "admin-token"], env={})
    assert code == 0
    assert token_route.called
    assert "Using existing agent 'worker-1' (agent-existing-2)" in capsys.readouterr().out
    _path, data = _read_agent_config(home)
    assert data["agent_id"] == "agent-existing-2"


@respx.mock
def test_agent_enroll_conflict_without_name_match_fails(home, capsys):
    respx.post(API + "/api/mc/agents").mock(return_value=httpx.Response(409, json={"detail": "agent already exists"}))
    respx.get(API + "/api/mc/agents").mock(return_value=httpx.Response(200, json={"items": [], "total": 0}))
    code = main(["agent", "enroll", "--name", "worker-1", "--token", "admin-token"], env={})
    assert code == 1
    err = capsys.readouterr().err
    assert "enrollment failed" in err and "HTTP 409" in err
    assert not (home / ".config" / "fmc" / "agent.json").exists()


@respx.mock
def test_agent_enroll_api_error_returns_1(home, capsys):
    respx.post(API + "/api/mc/agents").mock(return_value=httpx.Response(500, json={"detail": "db down"}))
    code = main(["agent", "enroll", "--name", "worker-1", "--token", "admin-token"], env={})
    assert code == 1
    err = capsys.readouterr().err
    assert "enrollment failed:" in err and "HTTP 500" in err and "db down" in err


@respx.mock
def test_agent_enroll_token_endpoint_failure_does_not_write_config(home, capsys):
    respx.post(API + "/api/mc/agents").mock(return_value=httpx.Response(201, json={"id": "agent-9", "name": "w"}))
    respx.post(API + "/api/mc/agents/agent-9/tokens").mock(
        return_value=httpx.Response(500, json={"detail": "token service down"})
    )
    code = main(["agent", "enroll", "--name", "w", "--token", "admin-token"], env={})
    assert code == 1
    assert "token service down" in capsys.readouterr().err
    assert not (home / ".config" / "fmc" / "agent.json").exists()


@respx.mock
def test_agent_enroll_timeout_reports_clear_error(home, capsys):
    respx.post(API + "/api/mc/agents").mock(side_effect=httpx.ReadTimeout("timed out"))
    code = main(["agent", "enroll", "--name", "w", "--token", "admin-token"], env={})
    assert code == 1
    err = capsys.readouterr().err
    assert "enrollment failed: request timed out after 15s: POST /api/mc/agents" in err


@respx.mock
def test_agent_enroll_http_handler_requires_model_flags(home, capsys):
    create = respx.post(API + "/api/mc/agents").mock(return_value=httpx.Response(201, json={"id": "a"}))
    code = main(["agent", "enroll", "--name", "w", "--token", "admin-token", "--handler", "http"], env={})
    assert code == 1
    assert "--handler http requires --model-base-url and --model-id" in capsys.readouterr().err
    assert not create.called


@respx.mock
def test_agent_enroll_with_model_settings_and_custom_output(tmp_path, capsys):
    create, token_route = _enroll_routes(agent_id="agent-http-1", token="fmc_http_secret_7777")
    output = tmp_path / "agent-http.json"
    code = main(
        [
            "agent",
            "enroll",
            "--name",
            "worker-1",
            "--token",
            "admin-token",
            "--handler",
            "http",
            "--model-base-url",
            "http://localhost:11434/v1",
            "--model-id",
            "llama3",
            "--model-provider",
            "openai_compatible",
            "--model-api-key",
            "sk-local-model-key",
            "--output",
            str(output),
        ],
        env={},
    )
    assert code == 0
    assert create.called and token_route.called
    assert file_mode(output) == 0o600
    data = json.loads(output.read_text())
    assert data["handler"] == {"type": "http"}
    assert data["model"] == {
        "base_url": "http://localhost:11434/v1",
        "model": "llama3",
        "provider": "openai_compatible",
        "api_key": "sk-local-model-key",
    }
    out = capsys.readouterr().out
    assert str(output) in out
    assert "sk-local-model-key" not in out


@respx.mock
def test_agent_enroll_scopes_label_and_json_output(home, capsys):
    create = respx.post(API + "/api/mc/agents").mock(
        return_value=httpx.Response(201, json={"id": "agent-uuid-1", "name": "worker-1"})
    )
    token_route = respx.post(API + "/api/mc/agents/agent-uuid-1/tokens").mock(
        return_value=httpx.Response(201, json={"id": "tok-9", "token": "fmc_json_secret_3333", "token_last_four": "3333"})
    )
    code = main(
        [
            "agent",
            "enroll",
            "--name",
            "worker-1",
            "--token",
            "admin-token",
            "--scopes",
            "tasks:read, messages:write",
            "--label",
            "worker-token",
            "--json",
        ],
        env={},
    )
    assert code == 0
    assert json.loads(create.calls[0].request.content) == {"name": "worker-1"}
    assert json.loads(token_route.calls[0].request.content) == {
        "label": "worker-token",
        "scopes": ["tasks:read", "messages:write"],
    }
    out = capsys.readouterr().out
    payload = json.loads(out)
    assert payload["agent_id"] == "agent-uuid-1"
    assert payload["agent_name"] == "worker-1"
    assert payload["created_agent"] is True
    assert payload["token_last_four"] == "3333"
    assert payload["token_id"] == "tok-9"
    assert payload["api_url"] == API
    assert "fmc_json_secret_3333" not in out


# -- fmc agent run ------------------------------------------------------------

def test_agent_run_delegates_to_runtime(monkeypatch):
    calls = {}

    def fake_execute_run(**kwargs):
        calls.update(kwargs)
        return 0

    monkeypatch.setattr("fmc_cli.main.execute_run", fake_execute_run)
    code = main(
        [
            "agent",
            "run",
            "--config",
            "agent.json",
            "--once",
            "--handler",
            "noop",
            "--log-level",
            "WARNING",
            "--api-url",
            "http://x:4100",
            "--token",
            "fmc_tok_1234",
            "--name",
            "renamed",
        ],
        env={"FMC_LOG_LEVEL": "INFO"},
    )
    assert code == 0
    assert calls == {
        "config_path": "agent.json",
        "handler": "noop",
        "once": True,
        "log_level": "WARNING",
        "api_url": "http://x:4100",
        "token": "fmc_tok_1234",
        "name": "renamed",
        "env": {"FMC_LOG_LEVEL": "INFO"},
    }


def test_agent_run_missing_config_exit_2(tmp_path, capsys):
    code = main(["agent", "run", "--config", str(tmp_path / "absent.json"), "--once"], env={})
    assert code == 2
    assert "agent config file not found" in capsys.readouterr().err


# -- fmc integration test -----------------------------------------------------

@respx.mock
def test_integration_test_success_prints_summary(capsys):
    route = respx.post(API + "/api/mc/integrations/local_models/test").mock(
        return_value=httpx.Response(200, json={"ok": True, "message": "reachable", "details": {"models": 2}})
    )
    code = main(["integration", "test", "local_models", "--token", "user-tok"], env={})
    assert code == 0
    request = route.calls[0].request
    assert request.headers["authorization"] == "Bearer user-tok"
    assert request.content == b""
    out = capsys.readouterr().out
    assert "OK: local_models" in out
    assert "message: reachable" in out
    assert 'details: {"models": 2}' in out


@respx.mock
def test_integration_test_failure_returns_1(capsys):
    respx.post(API + "/api/mc/integrations/s3/test").mock(
        return_value=httpx.Response(200, json={"ok": False, "message": "connection refused"})
    )
    code = main(["integration", "test", "s3", "--token", "user-tok"], env={})
    assert code == 1
    out = capsys.readouterr().out
    assert "FAILED: s3" in out
    assert "message: connection refused" in out


@respx.mock
def test_integration_test_json_output_and_env_token(capsys):
    payload = {"ok": True, "message": "flightplan reachable", "details": {"latency_ms": 12}}
    route = respx.post(API + "/api/mc/integrations/flightplan/test").mock(
        return_value=httpx.Response(200, json=payload)
    )
    code = main(["integration", "test", "flightplan", "--json"], env={"FMC_TOKEN": "env-user-token"})
    assert code == 0
    assert route.calls[0].request.headers["authorization"] == "Bearer env-user-token"
    assert json.loads(capsys.readouterr().out) == payload


@respx.mock
def test_integration_test_uses_stored_config_token(home, capsys):
    _write_cli_config(home, token="stored-user-token")
    route = respx.post(API + "/api/mc/integrations/hosting/test").mock(
        return_value=httpx.Response(200, json={"ok": True, "message": "ok"})
    )
    assert main(["integration", "test", "hosting"], env={}) == 0
    assert route.calls[0].request.headers["authorization"] == "Bearer stored-user-token"


@respx.mock
def test_integration_test_requires_login(capsys):
    route = respx.post(API + "/api/mc/integrations/agentic_hosting/test").mock(
        return_value=httpx.Response(200, json={"ok": True, "message": "ok"})
    )
    code = main(["integration", "test", "agentic_hosting"], env={})
    assert code == 1
    assert "not logged in" in capsys.readouterr().err
    assert not route.called


@respx.mock
def test_integration_test_api_error_returns_1(capsys):
    respx.post(API + "/api/mc/integrations/s3/test").mock(
        return_value=httpx.Response(404, json={"detail": "unknown integration"})
    )
    code = main(["integration", "test", "s3", "--token", "user-tok"], env={})
    assert code == 1
    err = capsys.readouterr().err
    assert "integration test failed:" in err
    assert "HTTP 404" in err and "unknown integration" in err


@respx.mock
def test_integration_test_non_object_response_is_failure(capsys):
    respx.post(API + "/api/mc/integrations/hosting/test").mock(
        return_value=httpx.Response(200, json=["unexpected"])
    )
    code = main(["integration", "test", "hosting", "--token", "t"], env={})
    assert code == 1
    assert "FAILED: hosting" in capsys.readouterr().out


@respx.mock
def test_integration_test_connection_error_returns_1(capsys):
    respx.post(API + "/api/mc/integrations/local_models/test").mock(side_effect=httpx.ConnectError("refused"))
    code = main(["integration", "test", "local_models", "--token", "t"], env={})
    assert code == 1
    assert "integration test failed:" in capsys.readouterr().err


def test_versions_match_package_semver():
    assert cli_version == agent_version == "0.1.0"
    assert sys.version_info >= (3, 9)
