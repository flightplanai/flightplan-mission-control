import io
import json
import sys

import httpx
import pytest
import respx

from fmc_agent.client import MissionControlClient
from fmc_cli.main import main
from fmc_cli.mcp_proxy import MCPProxy, ParseFailure, iter_messages


def _proxy(responder, stdin_bytes=b"", token="user-mcp-token", timeout=10.0, out=None):
    recorded = []

    def handler(request):
        recorded.append(request)
        return responder(request)

    client = MissionControlClient(
        api_url="http://mc.test",
        token=token,
        timeout=timeout,
        transport=httpx.MockTransport(handler),
        retries=0,
        sleep=lambda s: None,
    )
    output = out if out is not None else io.BytesIO()
    proxy = MCPProxy(client, stdin=io.BytesIO(stdin_bytes), stdout=output)
    return proxy, output, recorded, client


def _lines(output):
    return [json.loads(line) for line in output.getvalue().decode("utf-8").splitlines() if line.strip()]


def _framed(payload):
    body = json.dumps(payload).encode("utf-8")
    return b"Content-Length: %d\r\n\r\n" % len(body) + body


def _echo_upstream(request):
    payload = json.loads(request.content)
    request_id = payload.get("id")
    if payload.get("method") == "initialize":
        return httpx.Response(
            200,
            json={
                "jsonrpc": "2.0",
                "id": request_id,
                "result": {
                    "protocolVersion": "2025-06-18",
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "mission-control", "version": "0.1.0"},
                },
            },
        )
    if payload.get("method") == "tools/list":
        return httpx.Response(
            200,
            json={
                "jsonrpc": "2.0",
                "id": request_id,
                "result": {
                    "tools": [
                        {"name": "list_projects", "description": "List projects", "inputSchema": {"type": "object"}},
                        {"name": "create_task", "description": "Create a task", "inputSchema": {"type": "object"}},
                    ]
                },
            },
        )
    if payload.get("method") == "tools/call":
        name = payload["params"]["name"]
        return httpx.Response(
            200,
            json={
                "jsonrpc": "2.0",
                "id": request_id,
                "result": {"content": [{"type": "text", "text": "called %s" % name}], "isError": False},
            },
        )
    return httpx.Response(200, json={"jsonrpc": "2.0", "id": request_id, "result": {"ok": True}})


# -- forwarding ---------------------------------------------------------------

def test_initialize_is_forwarded_with_auth_and_response_returned():
    request = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}}}
    proxy, output, recorded, client = _proxy(_echo_upstream, (json.dumps(request) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    assert len(recorded) == 1
    upstream_request = recorded[0]
    assert upstream_request.method == "POST"
    assert str(upstream_request.url) == "http://mc.test/api/mc/mcp"
    assert upstream_request.headers["authorization"] == "Bearer user-mcp-token"
    assert upstream_request.headers["content-type"].startswith("application/json")
    assert json.loads(upstream_request.content) == request
    lines = _lines(output)
    assert len(lines) == 1
    assert lines[0]["jsonrpc"] == "2.0"
    assert lines[0]["id"] == 1
    assert lines[0]["result"]["serverInfo"]["name"] == "mission-control"
    assert "error" not in lines[0]


def test_full_session_tools_list_and_call_are_forwarded():
    messages = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
        {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "create_task", "arguments": {"title": "Ship it"}}},
    ]
    stdin = ("\n".join(json.dumps(m) for m in messages) + "\n").encode()
    proxy, output, recorded, client = _proxy(_echo_upstream, stdin)
    try:
        assert proxy.serve() == 0
    finally:
        client.close()

    # notifications/initialized is not forwarded
    assert len(recorded) == 3
    forwarded = [json.loads(r.content) for r in recorded]
    assert [f["method"] for f in forwarded] == ["initialize", "tools/list", "tools/call"]
    assert forwarded[2]["params"] == {"name": "create_task", "arguments": {"title": "Ship it"}}

    lines = _lines(output)
    assert [line["id"] for line in lines] == [1, 2, 3]
    assert [t["name"] for t in lines[1]["result"]["tools"]] == ["list_projects", "create_task"]
    assert lines[2]["result"]["content"][0]["text"] == "called create_task"


def test_notifications_only_input_produces_no_output():
    stdin = (
        json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"})
        + "\n"
        + json.dumps({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": 1}})
        + "\n"
    ).encode()
    proxy, output, recorded, client = _proxy(_echo_upstream, stdin)
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    assert recorded == []
    assert output.getvalue() == b""


def test_other_notifications_are_forwarded_best_effort_without_output():
    def responder(request):
        return httpx.Response(500, json={"detail": "boom"})

    stdin = (json.dumps({"jsonrpc": "2.0", "method": "custom/notice", "params": {}}) + "\n").encode()
    proxy, output, recorded, client = _proxy(responder, stdin)
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    assert len(recorded) == 1
    assert output.getvalue() == b""


def test_batch_requests_split_and_notifications_dropped():
    batch = [
        {"jsonrpc": "2.0", "id": "a", "method": "tools/list"},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": "b", "method": "tools/call", "params": {"name": "post_message", "arguments": {"body": "hi"}}},
    ]
    proxy, output, recorded, client = _proxy(_echo_upstream, (json.dumps(batch) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    assert len(recorded) == 2
    lines = _lines(output)
    assert isinstance(lines[0], list)
    assert [line["id"] for line in lines[0]] == ["a", "b"]
    assert "tools" in lines[0][0]["result"]
    assert lines[0][1]["result"]["content"][0]["text"] == "called post_message"


def test_empty_batch_returns_invalid_request():
    proxy, output, recorded, client = _proxy(_echo_upstream, b"[]\n")
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    assert recorded == []
    lines = _lines(output)
    assert lines == [{"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request: empty batch"}}]


def test_batch_of_only_notifications_produces_no_output():
    batch = [{"jsonrpc": "2.0", "method": "notifications/initialized"}]
    proxy, output, recorded, client = _proxy(_echo_upstream, (json.dumps(batch) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    assert recorded == []
    assert output.getvalue() == b""


# -- input validation ---------------------------------------------------------

def test_invalid_json_produces_parse_error_and_loop_continues():
    stdin = b"this is not json\n" + (json.dumps({"jsonrpc": "2.0", "id": 7, "method": "tools/list"}) + "\n").encode()
    proxy, output, recorded, client = _proxy(_echo_upstream, stdin)
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    lines = _lines(output)
    assert lines[0]["id"] is None
    assert lines[0]["error"]["code"] == -32700
    assert "Parse error" in lines[0]["error"]["message"]
    assert lines[1]["id"] == 7
    assert "tools" in lines[1]["result"]
    assert len(recorded) == 1


@pytest.mark.parametrize(
    "bad_message",
    [
        {"jsonrpc": "1.0", "id": 1, "method": "tools/list"},
        {"id": 1, "method": "tools/list"},
        {"jsonrpc": "2.0", "id": 1, "method": 42},
        {"jsonrpc": "2.0", "id": 1},
        "not-an-object",
        42,
    ],
)
def test_invalid_request_shape_returns_minus_32600(bad_message):
    proxy, output, recorded, client = _proxy(_echo_upstream, (json.dumps(bad_message) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    assert recorded == []
    lines = _lines(output)
    assert lines[0]["error"]["code"] == -32600
    if isinstance(bad_message, dict) and isinstance(bad_message.get("id"), int) and bad_message.get("jsonrpc") == "2.0":
        assert lines[0]["id"] == 1


def test_invalid_item_inside_batch_reports_invalid_request_per_item():
    batch = [{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, {"bad": True}]
    proxy, output, recorded, client = _proxy(_echo_upstream, (json.dumps(batch) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    lines = _lines(output)
    responses = lines[0]
    assert responses[0]["id"] == 1
    assert "tools" in responses[0]["result"]
    assert responses[1]["error"]["code"] == -32600


# -- framing ------------------------------------------------------------------

def test_content_length_framing_is_accepted_and_mirrored():
    first = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}
    second = {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}
    stdin = _framed(first) + _framed(second)
    proxy, output, recorded, client = _proxy(_echo_upstream, stdin)
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    raw = output.getvalue()
    # Parse two Content-Length frames out of the output stream.
    frames = []
    position = 0
    while position < len(raw):
        header_end = raw.index(b"\r\n\r\n", position)
        header = raw[position:header_end].decode("ascii")
        assert header.lower().startswith("content-length:")
        length = int(header.split(":", 1)[1].strip())
        body = raw[header_end + 4 : header_end + 4 + length]
        frames.append(json.loads(body))
        position = header_end + 4 + length
    assert [frame["id"] for frame in frames] == [1, 2]
    assert len(recorded) == 2


def test_mixed_framing_with_blank_lines_and_crlf_input():
    newline_message = (json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}) + "\r\n\r\n").encode()
    framed_message = _framed({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    proxy, output, recorded, client = _proxy(_echo_upstream, newline_message + framed_message)
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    raw = output.getvalue()
    first_line = raw.split(b"\n", 1)[0]
    assert json.loads(first_line)["id"] == 1
    assert b"Content-Length:" in raw


def test_invalid_content_length_header_yields_parse_error():
    stdin = b"Content-Length: nope\r\n\r\n" + (json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}) + "\n").encode()
    proxy, output, recorded, client = _proxy(_echo_upstream, stdin)
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    raw = output.getvalue()
    assert b"-32700" in raw
    # The newline-delimited message after the bad frame is still processed.
    tail = raw.split(b"\n", 1)[1]
    assert json.loads(tail)["id"] == 1


def test_truncated_content_length_body_yields_parse_error():
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).encode()
    stdin = b"Content-Length: %d\r\n\r\n" % (len(body) + 50) + body
    proxy, output, recorded, client = _proxy(_echo_upstream, stdin)
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    assert recorded == []
    raw = output.getvalue()
    assert b"Content-Length:" in raw
    assert b"-32700" in raw
    assert b"truncated message body" in raw


def test_iter_messages_yields_parse_failure_for_bad_json():
    items = list(iter_messages(io.BytesIO(b"(not json)\n")))
    assert len(items) == 1
    payload, framing = items[0]
    assert isinstance(payload, ParseFailure)
    assert framing == "newline"


# -- upstream error mapping ---------------------------------------------------

def test_upstream_401_maps_to_unauthorized_error():
    def responder(request):
        return httpx.Response(401, json={"detail": "invalid token"})

    proxy, output, recorded, client = _proxy(responder, (json.dumps({"jsonrpc": "2.0", "id": 5, "method": "tools/list"}) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    lines = _lines(output)
    assert lines[0]["id"] == 5
    assert lines[0]["error"]["code"] == -32001
    assert "Unauthorized" in lines[0]["error"]["message"]
    assert "invalid token" not in json.dumps(lines[0])  # token detail stays server-side
    assert "result" not in lines[0]


def test_upstream_403_maps_to_unauthorized_error():
    def responder(request):
        return httpx.Response(403, json={"detail": "forbidden"})

    proxy, output, _recorded, client = _proxy(responder, (json.dumps({"jsonrpc": "2.0", "id": 6, "method": "tools/call"}) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    assert _lines(output)[0]["error"]["code"] == -32001


@pytest.mark.parametrize(
    "status, expected_code, expected_fragment",
    [
        (404, -32601, "Method not found"),
        (400, -32602, "Invalid params"),
        (422, -32602, "Invalid params"),
        (429, -32000, "Rate limited"),
        (500, -32603, "Mission Control MCP error"),
        (503, -32603, "Mission Control MCP error"),
        (418, -32603, "HTTP 418"),
    ],
)
def test_upstream_http_errors_map_to_jsonrpc_codes(status, expected_code, expected_fragment):
    def responder(request):
        return httpx.Response(status, json={"detail": "upstream said no"})

    proxy, output, _recorded, client = _proxy(responder, (json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    error = _lines(output)[0]["error"]
    assert error["code"] == expected_code
    assert expected_fragment in error["message"]


def test_upstream_timeout_maps_to_internal_error():
    def responder(request):
        raise httpx.ReadTimeout("timed out", request=request)

    proxy, output, _recorded, client = _proxy(
        responder, (json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}) + "\n").encode(), timeout=2.0
    )
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    error = _lines(output)[0]["error"]
    assert error["code"] == -32603
    assert "timed out" in error["message"]


def test_upstream_connection_error_maps_to_internal_error():
    def responder(request):
        raise httpx.ConnectError("refused", request=request)

    proxy, output, _recorded, client = _proxy(responder, (json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    error = _lines(output)[0]["error"]
    assert error["code"] == -32603
    assert "Mission Control API unreachable" in error["message"]
    assert "http://mc.test" in error["message"]


def test_upstream_invalid_json_maps_to_internal_error():
    def responder(request):
        return httpx.Response(200, text="<html>not json</html>")

    proxy, output, _recorded, client = _proxy(responder, (json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    error = _lines(output)[0]["error"]
    assert error["code"] == -32603
    assert "invalid JSON" in error["message"]


def test_loop_continues_after_upstream_error():
    calls = []

    def responder(request):
        calls.append(request)
        if len(calls) == 1:
            return httpx.Response(500, json={"detail": "temporary"})
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": 2, "result": {"tools": []}})

    stdin = (
        json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        + "\n"
        + json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        + "\n"
    ).encode()
    proxy, output, _recorded, client = _proxy(responder, stdin)
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    lines = _lines(output)
    assert lines[0]["id"] == 1 and lines[0]["error"]["code"] == -32603
    assert lines[1] == {"jsonrpc": "2.0", "id": 2, "result": {"tools": []}}


# -- response normalisation ---------------------------------------------------

def test_upstream_jsonrpc_error_is_passed_through_with_request_id():
    def responder(request):
        return httpx.Response(
            200,
            json={"jsonrpc": "2.0", "id": 999, "error": {"code": -32602, "message": "Unknown tool", "data": {"tool": "x"}}},
        )

    proxy, output, _recorded, client = _proxy(
        responder,
        (json.dumps({"jsonrpc": "2.0", "id": "req-1", "method": "tools/call", "params": {"name": "x"}}) + "\n").encode(),
    )
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    line = _lines(output)[0]
    assert line["id"] == "req-1"
    assert line["error"] == {"code": -32602, "message": "Unknown tool", "data": {"tool": "x"}}
    assert "result" not in line


def test_upstream_error_as_string_is_wrapped():
    def responder(request):
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": 1, "error": "boom"})

    proxy, output, _recorded, client = _proxy(responder, (json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    line = _lines(output)[0]
    assert line["error"] == {"code": -32000, "message": "boom"}


def test_upstream_unwrapped_result_is_normalised():
    def responder(request):
        return httpx.Response(200, json={"tools": [{"name": "list_projects"}]})

    proxy, output, _recorded, client = _proxy(responder, (json.dumps({"jsonrpc": "2.0", "id": 3, "method": "tools/list"}) + "\n").encode())
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    line = _lines(output)[0]
    assert line == {"jsonrpc": "2.0", "id": 3, "result": {"tools": [{"name": "list_projects"}]}}


def test_text_stdout_stream_is_supported():
    output = io.StringIO()
    proxy, _output, _recorded, client = _proxy(
        _echo_upstream,
        (json.dumps({"jsonrpc": "2.0", "id": 4, "method": "tools/list"}) + "\n").encode(),
        out=output,
    )
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    lines = [json.loads(line) for line in output.getvalue().splitlines() if line.strip()]
    assert lines[0]["id"] == 4


def test_eof_returns_zero_with_no_requests():
    proxy, output, recorded, client = _proxy(_echo_upstream, b"")
    try:
        assert proxy.serve() == 0
    finally:
        client.close()
    assert recorded == []
    assert output.getvalue() == b""


# -- fmc mcp serve (CLI wiring) -----------------------------------------------

class _FakeStream:
    def __init__(self, buffer):
        self.buffer = buffer


API = "http://localhost:4100"


def test_mcp_serve_requires_token(capsys):
    code = main(["mcp", "serve"], env={})
    assert code == 1
    assert "not logged in" in capsys.readouterr().err


@respx.mock
def test_mcp_serve_via_main_forwards_with_stored_token(monkeypatch):
    from fmc_agent.store import write_private_json

    home = __import__("os").environ["HOME"]
    write_private_json(
        __import__("pathlib").Path(home) / ".config" / "fmc" / "config.json",
        {"api_url": API, "token": "stored-mcp-token"},
    )
    route = respx.post(API + "/api/mc/mcp").mock(
        side_effect=lambda request: httpx.Response(
            200,
            json={
                "jsonrpc": "2.0",
                "id": json.loads(request.content)["id"],
                "result": {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "mc", "version": "0.1.0"}},
            },
        )
    )
    stdin_buffer = io.BytesIO(
        (json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}}) + "\n").encode()
    )
    stdout_buffer = io.BytesIO()
    monkeypatch.setattr(sys, "stdin", _FakeStream(stdin_buffer))
    monkeypatch.setattr(sys, "stdout", _FakeStream(stdout_buffer))

    code = main(["mcp", "serve"], env={})

    assert code == 0
    assert route.called
    assert route.calls[0].request.headers["authorization"] == "Bearer stored-mcp-token"
    lines = [json.loads(line) for line in stdout_buffer.getvalue().decode().splitlines() if line.strip()]
    assert lines[0]["id"] == 1
    assert lines[0]["result"]["serverInfo"]["name"] == "mc"


@respx.mock
def test_mcp_serve_via_main_explicit_token_and_timeout(monkeypatch):
    route = respx.post("http://api.example:4100/api/mc/mcp").mock(
        return_value=httpx.Response(200, json={"jsonrpc": "2.0", "id": 9, "result": {"tools": []}})
    )
    stdin_buffer = io.BytesIO((json.dumps({"jsonrpc": "2.0", "id": 9, "method": "tools/list"}) + "\n").encode())
    stdout_buffer = io.BytesIO()
    monkeypatch.setattr(sys, "stdin", _FakeStream(stdin_buffer))
    monkeypatch.setattr(sys, "stdout", _FakeStream(stdout_buffer))

    code = main(
        ["mcp", "serve", "--api-url", "http://api.example:4100", "--token", "explicit-mcp-token", "--timeout", "5"],
        env={},
    )

    assert code == 0
    assert route.calls[0].request.headers["authorization"] == "Bearer explicit-mcp-token"
    assert json.loads(stdout_buffer.getvalue().decode())["result"] == {"tools": []}
