import json
import sys

import httpx
import pytest

from fmc_agent.config import ConfigError, HandlerConfig, ModelConfig
from fmc_agent.handlers import (
    CommandHandler,
    EchoHandler,
    HandlerError,
    HttpModelHandler,
    NoopHandler,
    build_handler,
    parse_command_output,
)


# -- echo / noop --------------------------------------------------------------

def test_echo_handler_message_and_task(make_config):
    handler = EchoHandler()
    config = make_config()
    assert handler.handle_message({"body": "  hello  "}, config).text == "Echo: hello"
    task = {"title": "Do it", "description": "With care"}
    assert handler.handle_task(task, config).text == "Echo: Do it\n\nWith care"
    assert handler.handle_task({"title": "Solo"}, config).text == "Echo: Solo"


def test_noop_handler(make_config):
    config = make_config()
    handler = NoopHandler("Roger.")
    assert handler.handle_message({"body": "hello"}, config).text == "Roger."
    assert handler.handle_task({"title": "t"}, config).text == "ok"


# -- command handler ----------------------------------------------------------

def test_command_handler_receives_json_on_stdin_and_returns_plain_text(make_config):
    script = "import json,sys; d=json.load(sys.stdin); print('got ' + d['type'] + ': ' + d['message']['body'])"
    handler = CommandHandler([sys.executable, "-c", script], timeout=10)
    result = handler.handle_message({"id": "m1", "body": "hello world"}, make_config())
    assert result.text == "got message: hello world"
    assert result.approval is None


def test_command_handler_task_payload_and_json_result(make_config):
    script = (
        "import json,sys; d=json.load(sys.stdin); "
        "print(json.dumps({'result': 'did ' + d['task']['id'], 'usage': {'tokens_in': 2, 'tokens_out': 3}}))"
    )
    handler = CommandHandler([sys.executable, "-c", script], timeout=10)
    result = handler.handle_task({"id": "task-9", "title": "T"}, make_config())
    assert result.text == "did task-9"
    assert result.usage == {"tokens_in": 2, "tokens_out": 3}


def test_command_handler_json_approval(make_config):
    script = (
        "import json; print(json.dumps({'text': 'Need sign-off', "
        "'approval': {'title': 'Approve deploy', 'description': 'Deploy to prod?'}}))"
    )
    handler = CommandHandler([sys.executable, "-c", script], timeout=10)
    result = handler.handle_task({"id": "t1", "title": "Deploy"}, make_config())
    assert result.text == "Need sign-off"
    assert result.approval == {"title": "Approve deploy", "description": "Deploy to prod?"}


def test_command_handler_puts_untrusted_text_only_on_stdin(make_config):
    # Shell metacharacters in the message must be treated as literal text.
    nasty = "'; echo pwned; $(touch /tmp/fmc-should-not-exist) `id` ; | && \"quoted\""
    script = "import json,sys; print(json.load(sys.stdin)['message']['body'])"
    handler = CommandHandler([sys.executable, "-c", script], timeout=10)
    result = handler.handle_message({"id": "m1", "body": nasty}, make_config())
    assert result.text == nasty


def test_command_handler_strips_agent_secrets_from_child_env(monkeypatch, make_config):
    monkeypatch.setenv("FMC_AGENT_TOKEN", "fmc_child_secret_1234")
    monkeypatch.setenv("FMC_MODEL_API_KEY", "sk-child-secret")
    monkeypatch.setenv("FMC_TOKEN", "user-token")
    monkeypatch.setenv("FMC_PASSWORD", "hunter2")
    monkeypatch.setenv("FMC_KEEP_ME", "visible")
    script = (
        "import json,os; "
        "print(json.dumps({k: os.environ.get(k) for k in "
        "['FMC_AGENT_TOKEN','FMC_MODEL_API_KEY','FMC_TOKEN','FMC_PASSWORD','FMC_KEEP_ME']}))"
    )
    handler = CommandHandler([sys.executable, "-c", script], timeout=10)
    result = handler.handle_message({"id": "m1", "body": "x"}, make_config())
    seen = json.loads(result.text)
    assert seen == {
        "FMC_AGENT_TOKEN": None,
        "FMC_MODEL_API_KEY": None,
        "FMC_TOKEN": None,
        "FMC_PASSWORD": None,
        "FMC_KEEP_ME": "visible",
    }


def test_command_handler_error_cases(make_config):
    config = make_config()
    failing = CommandHandler([sys.executable, "-c", "import sys; sys.stderr.write('bad input'); sys.exit(3)"])
    with pytest.raises(HandlerError, match="command exited with status 3: bad input"):
        failing.handle_message({"body": "x"}, config)

    silent = CommandHandler([sys.executable, "-c", "pass"])
    with pytest.raises(HandlerError, match="command produced no output"):
        silent.handle_message({"body": "x"}, config)

    missing = CommandHandler(["/nonexistent/fmc-handler-binary"])
    with pytest.raises(HandlerError, match="command not found"):
        missing.handle_message({"body": "x"}, config)

    slow = CommandHandler([sys.executable, "-c", "import time; time.sleep(5)"], timeout=0.2)
    with pytest.raises(HandlerError, match="command timed out after 0.2s"):
        slow.handle_message({"body": "x"}, config)


def test_parse_command_output_variants():
    assert parse_command_output("plain text\n").text == "plain text"
    assert parse_command_output('{"text": "t"}').text == "t"
    assert parse_command_output('{"reply": "r"}').text == "r"
    assert parse_command_output('"just a string"').text == "just a string"
    parsed = parse_command_output('{"result": "done", "approval": {"title": "T"}}')
    assert parsed.text == "done"
    assert parsed.approval == {"title": "T", "description": "T"}
    only_approval = parse_command_output('{"approval": {"title": "Approve", "description": "Please"}}')
    assert only_approval.text == ""
    assert only_approval.approval == {"title": "Approve", "description": "Please"}
    with pytest.raises(HandlerError):
        parse_command_output("   ", "some stderr")


# -- HTTP model handler -------------------------------------------------------

def _model_handler(responder, recorded):
    def handler(request):
        recorded.append(request)
        return responder(request)

    return httpx.MockTransport(handler)


def test_http_model_handler_success_and_headers():
    recorded = []
    body = {
        "choices": [{"message": {"role": "assistant", "content": "  Model answer  "}}],
        "usage": {"prompt_tokens": 4, "completion_tokens": 6, "total_tokens": 10},
    }
    handler = HttpModelHandler(
        ModelConfig(
            provider="openai_compatible",
            base_url="https://model.test/v1/",
            api_key="sk-model-key",
            model="test-model",
            timeout=3.0,
            system_prompt="Be concise.",
            temperature=0.1,
        ),
        transport=_model_handler(lambda r: httpx.Response(200, json=body), recorded),
    )
    config = type("C", (), {"agent_id": "agent-1", "name": "a"})()
    result = handler.handle_message({"body": "Hi", "project_id": "p1"}, config)
    assert result.text == "Model answer"
    assert result.usage == {"tokens_in": 4, "tokens_out": 6, "total_tokens": 10}
    request = recorded[0]
    assert str(request.url) == "https://model.test/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer sk-model-key"
    payload = json.loads(request.content)
    assert payload["model"] == "test-model"
    assert payload["stream"] is False
    assert payload["temperature"] == 0.1
    assert payload["messages"][0] == {"role": "system", "content": "Be concise."}
    assert "project_id: p1" in payload["messages"][1]["content"]
    assert "Hi" in payload["messages"][1]["content"]
    handler.close()


def test_http_model_handler_task_prompt_and_content_parts():
    recorded = []

    def responder(request):
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": [{"type": "text", "text": "part1 "}, {"type": "text", "text": "part2"}]}}]},
        )

    handler = HttpModelHandler(
        ModelConfig(base_url="https://model.test/v1/chat/completions", model="m"),
        transport=_model_handler(responder, recorded),
    )
    config = type("C", (), {"agent_id": "agent-1", "name": "a"})()
    result = handler.handle_task({"title": "Write report", "description": "Monthly", "project_id": "p2"}, config)
    assert result.text == "part1 part2"
    assert result.usage is None
    assert str(recorded[0].url) == "https://model.test/v1/chat/completions"
    payload = json.loads(recorded[0].content)
    assert "Task: Write report" in payload["messages"][1]["content"]
    assert "Monthly" in payload["messages"][1]["content"]
    assert "project_id: p2" in payload["messages"][1]["content"]
    assert "authorization" not in recorded[0].headers  # no api key configured
    handler.close()


def test_http_model_handler_error_cases():
    config = type("C", (), {"agent_id": "agent-1", "name": "a"})()

    def timeout_transport(request):
        raise httpx.ReadTimeout("timed out", request=request)

    timed = HttpModelHandler(
        ModelConfig(base_url="https://model.test/v1", model="m", timeout=1.5),
        transport=httpx.MockTransport(timeout_transport),
    )
    with pytest.raises(HandlerError, match="model request timed out after 1.5s"):
        timed.handle_message({"body": "x"}, config)
    timed.close()

    down = HttpModelHandler(
        ModelConfig(base_url="https://model.test/v1", model="m"),
        transport=httpx.MockTransport(lambda r: httpx.Response(500, text="server exploded")),
    )
    with pytest.raises(HandlerError, match="model request failed with HTTP 500: server exploded"):
        down.handle_message({"body": "x"}, config)
    down.close()

    empty = HttpModelHandler(
        ModelConfig(base_url="https://model.test/v1", model="m"),
        transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"choices": []})),
    )
    with pytest.raises(HandlerError, match="no choices"):
        empty.handle_message({"body": "x"}, config)
    empty.close()

    not_json = HttpModelHandler(
        ModelConfig(base_url="https://model.test/v1", model="m"),
        transport=httpx.MockTransport(lambda r: httpx.Response(200, text="not json")),
    )
    with pytest.raises(HandlerError, match="invalid JSON"):
        not_json.handle_message({"body": "x"}, config)
    not_json.close()

    blank = HttpModelHandler(
        ModelConfig(base_url="https://model.test/v1", model="m"),
        transport=httpx.MockTransport(
            lambda r: httpx.Response(200, json={"choices": [{"message": {"content": "   "}}]})
        ),
    )
    with pytest.raises(HandlerError, match="no text"):
        blank.handle_message({"body": "x"}, config)
    blank.close()

    conn = HttpModelHandler(
        ModelConfig(base_url="https://model.test/v1", model="m", timeout=0.5),
        transport=httpx.MockTransport(
            lambda r: (_ for _ in ()).throw(httpx.ConnectError("refused", request=r))
        ),
    )
    with pytest.raises(HandlerError, match="model request failed: ConnectError"):
        conn.handle_message({"body": "x"}, config)
    conn.close()


def test_http_model_handler_requires_model_config():
    with pytest.raises(ConfigError, match="requires model.base_url"):
        HttpModelHandler(ModelConfig())
    with pytest.raises(ConfigError, match="requires model.base_url"):
        HttpModelHandler(ModelConfig(base_url="https://m.example/v1"))


def test_endpoint_url_join():
    assert HttpModelHandler.endpoint_url("https://m.example/v1") == "https://m.example/v1/chat/completions"
    assert HttpModelHandler.endpoint_url("https://m.example/v1/") == "https://m.example/v1/chat/completions"
    assert (
        HttpModelHandler.endpoint_url("https://m.example/v1/chat/completions")
        == "https://m.example/v1/chat/completions"
    )


# -- factory ------------------------------------------------------------------

def test_build_handler_selects_implementation(make_config):
    assert isinstance(build_handler(make_config(handler=HandlerConfig(type="echo"))), EchoHandler)
    assert isinstance(build_handler(make_config(handler=HandlerConfig(type="noop"))), NoopHandler)
    assert isinstance(
        build_handler(make_config(handler=HandlerConfig(type="command", command=["/bin/echo"]))), CommandHandler
    )
    http_handler = build_handler(
        make_config(
            handler=HandlerConfig(type="http"),
            model=ModelConfig(base_url="https://m.example/v1", model="m"),
        )
    )
    assert isinstance(http_handler, HttpModelHandler)
    http_handler.close()


def test_build_handler_unknown_type_raises(make_config):
    with pytest.raises(ConfigError, match="unknown handler type"):
        build_handler(make_config(handler=HandlerConfig(type="magic")))
