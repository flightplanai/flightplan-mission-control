"""Audit regression tests for CLI framing, token resolution and default scopes."""

import io
import json

import httpx
import pytest
import respx

from fmc_agent.store import write_private_json
from fmc_cli.enroll import DEFAULT_RUNTIME_SCOPES
from fmc_cli.main import main
from fmc_cli.mcp_proxy import iter_messages


def _frame(payload):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    return b"Content-Length: %d\r\n\r\n" % len(body) + body


@pytest.mark.parametrize("as_text", [True, False])
def test_content_length_multibyte_frames_do_not_corrupt_next_message(as_text):
    first = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"text": "café 🚀"}}
    second = {"jsonrpc": "2.0", "id": 2, "method": "ping"}
    raw = _frame(first) + _frame(second)
    stream = io.StringIO(raw.decode("utf-8")) if as_text else io.BytesIO(raw)

    messages = list(iter_messages(stream))

    assert messages == [(first, "content-length"), (second, "content-length")]


def test_default_runtime_scopes_cover_approval_requests():
    for scope in ("tasks:read", "tasks:write", "messages:read", "messages:write", "approvals:request"):
        assert scope in DEFAULT_RUNTIME_SCOPES


def test_mcp_serve_accepts_agent_token_env(monkeypatch, capsys):
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["authorization"] = request.headers.get("authorization")
        payload = json.loads(request.content)
        return httpx.Response(
            200,
            json={"jsonrpc": "2.0", "id": payload["id"], "result": {"tools": []}},
        )

    class _MockedClient(httpx.Client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = httpx.MockTransport(handler)
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", _MockedClient)
    stdin = io.StringIO(json.dumps({"jsonrpc": "2.0", "id": 7, "method": "tools/list"}) + "\n")
    monkeypatch.setattr("sys.stdin", type("_S", (), {"buffer": stdin})())

    code = main(
        ["mcp", "serve", "--api-url", "http://mc.test"],
        env={"FMC_AGENT_TOKEN": "fmc_agent_token_xyz"},
    )

    assert code == 0
    assert captured["authorization"] == "Bearer fmc_agent_token_xyz"
    out = capsys.readouterr().out
    responses = [json.loads(line) for line in out.splitlines() if line.strip()]
    assert responses[0]["id"] == 7
    assert responses[0]["result"] == {"tools": []}


def test_mcp_serve_user_token_takes_precedence_over_agent_token(monkeypatch, capsys, home):
    config_path = home / "config.json"
    write_private_json(str(config_path), {"api_url": "http://mc.test", "token": "user-cli-token"})
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["authorization"] = request.headers.get("authorization")
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": 1, "result": {}})

    class _MockedClient(httpx.Client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = httpx.MockTransport(handler)
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", _MockedClient)
    stdin = io.StringIO(json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"}) + "\n")
    monkeypatch.setattr("sys.stdin", type("_S", (), {"buffer": stdin})())

    code = main(
        ["mcp", "serve"],
        env={"FMC_AGENT_TOKEN": "agent-should-not-win", "FMC_CONFIG": str(config_path)},
    )

    assert code == 0
    assert captured["authorization"] == "Bearer user-cli-token"


def test_cli_unreachable_api_returns_clean_error_without_traceback(capsys):
    # Nothing listens on this loopback port; connection refused should exit 1 cleanly.
    code = main(
        ["integration", "test", "s3", "--api-url", "http://127.0.0.1:1", "--token", "tok"],
        env={},
    )
    assert code == 1
    captured = capsys.readouterr()
    assert "error:" in captured.err
    assert "Traceback" not in captured.err
