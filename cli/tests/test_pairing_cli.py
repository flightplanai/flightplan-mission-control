"""Pairing CLI tests for `fmc agent pair` and `fmc agent enroll --code`."""

from __future__ import annotations

import json

import httpx
import pytest
import respx

from fmc_agent.store import file_mode
from fmc_cli.enroll import pair_agent
from fmc_cli.main import build_parser, main

API = "http://pair.test:4100"
RAW_CODE = "fpair_" + "A" * 32
RAW_TOKEN = "fmc_" + "secret" * 6 + "9876"


def _mock_claim(status=200, payload=None):
    return respx.post(API + "/api/mc/enrollment-codes/claim").mock(
        return_value=httpx.Response(
            status,
            json=payload
            if payload is not None
            else {
                "token": RAW_TOKEN,
                "agent_id": "agent-pair-1",
                "token_type": "bearer",
                "expires_at": "2099-01-01T00:00:00Z",
            },
        )
    )


def test_parser_pair_and_enroll_code_flags():
    args = build_parser().parse_args(
        ["agent", "pair", "--code", RAW_CODE, "--api-url", API, "--name", "local-bot", "--output", "/tmp/p.json"]
    )
    assert args.command == "agent" and args.agent_command == "pair"
    assert args.code == RAW_CODE and args.api_url == API and args.name == "local-bot" and args.output == "/tmp/p.json"
    assert args.func.__name__ == "cmd_agent_pair"

    enroll_args = build_parser().parse_args(["agent", "enroll", "--code", RAW_CODE, "--api-url", API])
    assert enroll_args.agent_command == "enroll" and enroll_args.code == RAW_CODE
    assert enroll_args.func.__name__ == "cmd_agent_enroll"


@respx.mock
def test_pair_success_writes_0600_config_and_never_prints_token_or_code(home, capsys):
    route = _mock_claim()
    # Existing admin login in CLI config must NOT be sent to the public claim endpoint.
    cli_cfg = home / ".config" / "fmc" / "config.json"
    cli_cfg.parent.mkdir(parents=True)
    cli_cfg.write_text(json.dumps({"api_url": API, "token": "user-admin-token-should-not-be-sent"}))

    code = main(
        ["agent", "pair", "--code", RAW_CODE, "--api-url", API, "--name", "Local Bot"],
        env={},
    )
    assert code == 0
    assert route.called
    request = route.calls[0].request
    assert json.loads(request.content) == {"code": RAW_CODE, "name": "Local Bot"}
    assert "authorization" not in request.headers

    out, err = capsys.readouterr()
    assert err == ""
    assert RAW_TOKEN not in out and RAW_CODE not in out
    assert "user-admin-token-should-not-be-sent" not in out
    assert RAW_TOKEN[-4:] in out and "agent-pair-1" in out

    path = home / ".config" / "fmc" / "agent.json"
    assert file_mode(path) == 0o600
    data = json.loads(path.read_text())
    assert data == {
        "api_url": API,
        "token": RAW_TOKEN,
        "agent_id": "agent-pair-1",
        "agent_name": "Local Bot",
    }


@respx.mock
def test_pair_custom_output_and_default_name(home, tmp_path, capsys):
    _mock_claim(payload={"token": RAW_TOKEN, "agent_id": "a-custom"})
    target = tmp_path / "nested" / "paired.json"
    assert main(["agent", "pair", "--code", RAW_CODE, "--api-url", API, "--output", str(target)], env={}) == 0
    assert file_mode(target) == 0o600
    saved = json.loads(target.read_text())
    assert saved["agent_name"] == "Paired agent"
    assert saved["agent_id"] == "a-custom"
    assert RAW_TOKEN not in capsys.readouterr().out


@respx.mock
def test_enroll_with_code_uses_public_pairing_without_login(home, capsys):
    route = _mock_claim()
    code = main(["agent", "enroll", "--code", RAW_CODE, "--api-url", API, "--output", str(home / "agent.json")], env={})
    assert code == 0
    assert route.called
    assert "authorization" not in route.calls[0].request.headers
    captured = capsys.readouterr()
    assert RAW_TOKEN not in captured.out and RAW_CODE not in captured.out
    assert json.loads((home / "agent.json").read_text())["token"] == RAW_TOKEN


@respx.mock
@pytest.mark.parametrize(
    "status,detail",
    [(401, "Invalid or expired enrollment code"), (429, "Too many pairing attempts; try again later"), (500, "database offline")],
)
def test_pair_claim_failures_exit_1_cleanly_without_writing_config(home, capsys, status, detail):
    _mock_claim(status=status, payload={"detail": detail})
    target = home / "should-not-exist.json"
    code = main(["agent", "pair", "--code", RAW_CODE, "--api-url", API, "--output", str(target)], env={})
    assert code == 1
    captured = capsys.readouterr()
    assert detail in captured.err
    assert str(status) in captured.err or status == 429
    assert RAW_CODE not in captured.err and RAW_TOKEN not in captured.err
    assert not target.exists()


@respx.mock
def test_pair_timeout_and_connection_errors_exit_1(home, capsys):
    respx.post(API + "/api/mc/enrollment-codes/claim").mock(side_effect=httpx.ReadTimeout("timed out"))
    assert main(["agent", "pair", "--code", RAW_CODE, "--api-url", API], env={}) == 1
    err = capsys.readouterr().err
    assert "timed out" in err.lower() and RAW_CODE not in err

    respx.post(API + "/api/mc/enrollment-codes/claim").mock(side_effect=httpx.ConnectError("refused"))
    assert main(["agent", "pair", "--code", RAW_CODE, "--api-url", API], env={}) == 1
    assert "error:" in capsys.readouterr().err


def test_pair_agent_helper_rejects_short_code_without_network(tmp_path):
    with pytest.raises(ValueError):
        pair_agent("short", API, output_path=str(tmp_path / "x.json"))
