import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from fmc_agent.cli import build_parser, execute_check, main
from fmc_agent.store import file_mode, write_private_json


class _FakeHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # keep test output quiet
        return

    def _send(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return None
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def _record(self, method):
        state = self.server.state
        state["requests"].append(
            {"method": method, "path": self.path, "auth": self.headers.get("Authorization")}
        )
        return state

    def _reject_unauthorized(self):
        if self.path.startswith("/api/mc/") and self.headers.get("Authorization") != "Bearer fmc_cli_test_token_5678":
            self._send(401, {"detail": "invalid token"})
            return True
        return False

    def do_GET(self):
        state = self._record("GET")
        if self.path == "/api/health":
            self._send(200, {"status": "ok", "version": "0.1.0"})
            return
        if self.path.startswith("/api/mc/messages"):
            self._send(200, {"items": state["messages"], "total": len(state["messages"])})
            return
        if self.path.startswith("/api/mc/tasks"):
            self._send(200, {"items": state["tasks"], "total": len(state["tasks"])})
            return
        self._send(404, {"detail": "not found"})

    def do_POST(self):
        state = self._record("POST")
        payload = self._body()
        if self._reject_unauthorized():
            return
        if self.path.endswith("/heartbeat"):
            state["heartbeats"] += 1
            self._send(200, {"ok": True})
            return
        if self.path.startswith("/api/mc/messages"):
            state["posted"].append(payload)
            self._send(201, {"id": "msg-out-1", "sender_type": "agent", **payload})
            return
        if self.path.endswith("/messages") and self.path.startswith("/api/mc/tasks/"):
            state["comments"].append((self.path.split("/")[4], payload.get("body")))
            self._send(201, {"id": "tmsg-1", "body": payload.get("body")})
            return
        self._send(404, {"detail": "not found"})

    def do_PATCH(self):
        state = self._record("PATCH")
        payload = self._body()
        if self._reject_unauthorized():
            return
        if self.path.startswith("/api/mc/tasks/"):
            task_id = self.path.split("/")[4]
            state["updates"].append((task_id, payload))
            for task in state["tasks"]:
                if task["id"] == task_id:
                    task.update(payload)
            self._send(200, {"id": task_id, **payload})
            return
        self._send(404, {"detail": "not found"})


@pytest.fixture
def fake_server():
    state = {
        "requests": [],
        "heartbeats": 0,
        "messages": [],
        "tasks": [],
        "posted": [],
        "updates": [],
        "comments": [],
    }
    server = ThreadingHTTPServer(("127.0.0.1", 0), _FakeHandler)
    server.state = state
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address[:2]
    try:
        yield "http://127.0.0.1:%d" % port, state
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def _agent_config(tmp_path, api_url, **extra):
    data = {
        "api_url": api_url,
        "token": "fmc_cli_test_token_5678",
        "agent_id": "agent-cli-1",
        "agent_name": "cli-agent",
        "process_backlog": True,
        "retries": 0,
        "request_timeout": 2.0,
    }
    data.update(extra)
    path = tmp_path / "agent.json"
    write_private_json(path, data)
    return path


def test_parser_requires_a_command():
    with pytest.raises(SystemExit) as info:
        build_parser().parse_args([])
    assert info.value.code == 2


def test_parser_run_flags():
    args = build_parser().parse_args(["run", "--config", "a.json", "--once", "--handler", "noop", "--log-level", "DEBUG"])
    assert args.command == "run"
    assert args.config == "a.json"
    assert args.once is True
    assert args.handler == "noop"
    assert args.log_level == "DEBUG"


def test_version_flag(capsys):
    with pytest.raises(SystemExit) as info:
        main(["--version"], env={})
    assert info.value.code == 0
    assert "fmc-agent" in capsys.readouterr().out


def test_run_once_against_real_http_server(tmp_path, fake_server, capsys):
    base_url, state = fake_server
    state["messages"].append(
        {
            "id": "m-in-1",
            "body": "hello over http",
            "sender_type": "user",
            "sender_id": "user-1",
            "created_at": "2026-01-01T00:00:00.000Z",
        }
    )
    state["tasks"].append(
        {
            "id": "task-http-1",
            "project_id": "proj-1",
            "title": "Run over HTTP",
            "description": "via fake server",
            "status": "queued",
            "assignee_agent_id": "agent-cli-1",
            "result": None,
            "created_by": "user-1",
            "created_at": "2026-01-01T00:00:00.000Z",
            "updated_at": "2026-01-01T00:00:00.000Z",
        }
    )
    state["tasks"].append(
        {
            "id": "task-other",
            "project_id": "proj-1",
            "title": "Not mine",
            "description": "",
            "status": "queued",
            "assignee_agent_id": "someone-else",
            "result": None,
            "created_by": "user-1",
            "created_at": "2026-01-01T00:00:00.000Z",
            "updated_at": "2026-01-01T00:00:00.000Z",
        }
    )
    config_path = _agent_config(tmp_path, base_url)
    assert file_mode(config_path) == 0o600

    code = main(
        ["run", "--once", "--config", str(config_path)],
        env={"FMC_LOG_LEVEL": "WARNING"},
    )

    assert code == 0
    assert state["heartbeats"] == 1
    assert state["posted"] == [{"body": "Echo: hello over http", "agent_id": "agent-cli-1"}]
    assert state["updates"] == [
        ("task-http-1", {"status": "in_progress"}),
        ("task-http-1", {"status": "done", "result": "Echo: Run over HTTP\n\nvia fake server"}),
    ]
    assert state["comments"] == [("task-http-1", "Result: Echo: Run over HTTP\n\nvia fake server")]
    assert all(entry["auth"] == "Bearer fmc_cli_test_token_5678" for entry in state["requests"])
    assert all("/api/mc/agents/agent-cli-1/heartbeat" != entry["path"] for entry in state["requests"] if entry["method"] != "POST")


def test_run_handler_override_and_secrets_not_in_output(tmp_path, fake_server, capsys):
    base_url, state = fake_server
    state["messages"].append(
        {
            "id": "m-in-2",
            "body": "hello",
            "sender_type": "user",
            "sender_id": "user-1",
            "created_at": "2026-01-01T00:00:00.000Z",
        }
    )
    config_path = _agent_config(tmp_path, base_url)

    code = main(
        ["run", "--once", "--config", str(config_path), "--handler", "noop", "--log-level", "DEBUG"],
        env={},
    )

    assert code == 0
    assert state["posted"] == [{"body": "Acknowledged.", "agent_id": "agent-cli-1"}]
    captured = capsys.readouterr()
    assert "fmc_cli_test_token_5678" not in captured.out
    assert "fmc_cli_test_token_5678" not in captured.err
    assert "agent runtime starting" in captured.err


def test_run_missing_config_returns_2(tmp_path, capsys):
    code = main(["run", "--config", str(tmp_path / "absent.json")], env={})
    assert code == 2
    assert "agent config file not found" in capsys.readouterr().err


def test_run_invalid_config_returns_2(tmp_path, capsys):
    path = tmp_path / "bad.json"
    path.write_text('{"handler": "http"}', encoding="utf-8")
    code = main(["run", "--config", str(path), "--once"], env={})
    assert code == 2
    assert "requires model.base_url" in capsys.readouterr().err


def test_run_auth_rejection_returns_2(tmp_path, fake_server, capsys):
    base_url, state = fake_server
    config_path = _agent_config(tmp_path, base_url, token="fmc_wrong_token_0000")
    code = main(["run", "--once", "--config", str(config_path)], env={"FMC_LOG_LEVEL": "ERROR"})
    assert code == 2


def test_check_command_redacts_secrets(tmp_path, capsys):
    path = tmp_path / "agent.json"
    write_private_json(
        path,
        {
            "api_url": "http://localhost:4100",
            "token": "fmc_supersecret1234",
            "agent_id": "a-1",
            "handler": {"type": "command", "command": ["/usr/local/bin/helper", "--secret", "arg-secret"]},
            "model": {"base_url": "https://m.example/v1", "api_key": "sk-command-secret", "model": "m"},
        },
    )
    code = main(["check", "--config", str(path)], env={})
    assert code == 0
    output = capsys.readouterr().out
    payload = json.loads(output)
    assert payload["ok"] is True
    assert payload["config"]["token"] == "fmc_***1234"
    assert payload["config"]["model"]["api_key"] == "***"
    assert payload["config"]["handler"]["command"] == ["/usr/local/bin/helper", "...(2 args)"]
    assert "fmc_supersecret1234" not in output
    assert "sk-command-secret" not in output
    assert "arg-secret" not in output


def test_check_command_ping(tmp_path, fake_server, capsys):
    base_url, _state = fake_server
    path = tmp_path / "agent.json"
    write_private_json(path, {"api_url": base_url, "token": "fmc_ping_token_1234", "agent_id": "a-1"})
    code = main(["check", "--config", str(path), "--ping"], env={})
    assert code == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["ok"] is True
    assert payload["health"]["ok"] is True
    assert payload["health"]["response"]["status"] == "ok"


def test_execute_check_ping_failure_returns_1(tmp_path, capsys):
    path = tmp_path / "agent.json"
    write_private_json(
        path, {"api_url": "http://127.0.0.1:9", "token": "fmc_ping_token_1234", "agent_id": "a-1", "request_timeout": 0.3}
    )
    code = execute_check(config_path=str(path), ping=True, env={})
    assert code == 1
    payload = json.loads(capsys.readouterr().out)
    assert payload["ok"] is False
    assert payload["health"]["ok"] is False
