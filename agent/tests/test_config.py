import json

import pytest

from fmc_agent.config import ConfigError, load_agent_config, redact_token


def _write(tmp_path, data, name="agent.json"):
    path = tmp_path / name
    path.write_text(json.dumps(data), encoding="utf-8")
    return str(path)


def test_defaults_without_file_or_env(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    monkeypatch.delenv("FMC_AGENT_CONFIG", raising=False)
    config = load_agent_config(env={})
    assert config.api_url == "http://localhost:4100"
    assert config.token is None
    assert config.agent_id is None
    assert config.name.startswith("agent-")
    assert config.handler.type == "echo"
    assert config.model.base_url == ""
    assert config.heartbeat_interval == 15.0
    assert config.poll_interval == 3.0
    assert config.request_timeout == 10.0
    assert config.retries == 2
    assert config.retry_backoff == 0.5
    assert config.max_backoff == 30.0
    assert config.process_backlog is False
    assert config.require_approval_for_tasks is False
    assert config.log_level == "INFO"
    assert config.config_path is None


def test_file_config_is_loaded(tmp_path):
    path = _write(
        tmp_path,
        {
            "api_url": "http://mc.internal:4100/",
            "token": "fmc_file_token_9876",
            "agent_id": "11111111-2222-3333-4444-555555555555",
            "agent_name": "file-agent",
            "heartbeat_interval": 20,
            "poll_interval": 1.5,
            "request_timeout": 7,
            "retries": 1,
            "retry_backoff": 0.25,
            "max_backoff": 12,
            "process_backlog": True,
            "message_page_limit": 10,
            "task_page_limit": 20,
            "max_tasks_per_cycle": 2,
            "require_approval_for_tasks": True,
            "log_level": "debug",
            "scopes": ["tasks:read", "messages:write"],
            "handler": {"type": "http", "timeout": 12},
            "model": {
                "provider": "flightplan",
                "base_url": "https://model.example/v1",
                "api_key": "sk-file-secret",
                "model": "router-model",
                "timeout": 25,
                "temperature": 0.2,
                "system_prompt": "Be brief.",
            },
        },
    )
    config = load_agent_config(path=path, env={})
    assert config.api_url == "http://mc.internal:4100"
    assert config.token == "fmc_file_token_9876"
    assert config.agent_id == "11111111-2222-3333-4444-555555555555"
    assert config.name == "file-agent"
    assert config.config_path == path
    assert config.heartbeat_interval == 20.0
    assert config.poll_interval == 1.5
    assert config.request_timeout == 7.0
    assert config.retries == 1
    assert config.retry_backoff == 0.25
    assert config.max_backoff == 12.0
    assert config.process_backlog is True
    assert config.message_page_limit == 10
    assert config.task_page_limit == 20
    assert config.max_tasks_per_cycle == 2
    assert config.require_approval_for_tasks is True
    assert config.log_level == "DEBUG"
    assert config.scopes == ["tasks:read", "messages:write"]
    assert config.handler.type == "http"
    assert config.handler.timeout == 12.0
    assert config.model.provider == "flightplan"
    assert config.model.base_url == "https://model.example/v1"
    assert config.model.api_key == "sk-file-secret"
    assert config.model.model == "router-model"
    assert config.model.timeout == 25.0
    assert config.model.temperature == 0.2
    assert config.model.system_prompt == "Be brief."


def test_handler_string_form_and_command_argv(tmp_path):
    path = _write(tmp_path, {"handler": "noop"})
    assert load_agent_config(path=path, env={}).handler.type == "noop"

    path = _write(
        tmp_path,
        {"handler": {"type": "command", "command": "python3 -c 'print(1)'", "cwd": "/tmp", "timeout": 5}},
        name="cmd.json",
    )
    config = load_agent_config(path=path, env={})
    assert config.handler.type == "command"
    assert config.handler.command == ["python3", "-c", "print(1)"]
    assert config.handler.cwd == "/tmp"
    assert config.handler.timeout == 5.0

    path = _write(tmp_path, {"handler": {"type": "command", "command": ["/bin/echo", "hi"]}}, name="cmd2.json")
    assert load_agent_config(path=path, env={}).handler.command == ["/bin/echo", "hi"]


def test_model_flat_keys_in_file(tmp_path):
    path = _write(
        tmp_path,
        {
            "handler": "http",
            "model_base_url": "http://localhost:11434/v1",
            "model_id": "llama3",
            "model_api_key": "local-key",
            "model_provider": "openai_compatible",
            "model_timeout": 9,
            "system_prompt": "Flat prompt.",
        },
    )
    config = load_agent_config(path=path, env={})
    assert config.model.base_url == "http://localhost:11434/v1"
    assert config.model.model == "llama3"
    assert config.model.api_key == "local-key"
    assert config.model.timeout == 9.0
    assert config.model.system_prompt == "Flat prompt."


def test_env_overrides_file(tmp_path):
    path = _write(
        tmp_path,
        {"api_url": "http://file.test", "token": "file-token", "poll_interval": 9, "handler": "echo"},
    )
    env = {
        "FMC_API_URL": "http://env.test:4100/",
        "FMC_AGENT_TOKEN": "env-token",
        "FMC_AGENT_ID": "agent-env",
        "FMC_AGENT_NAME": "env-agent",
        "FMC_HEARTBEAT_INTERVAL": "7",
        "FMC_POLL_INTERVAL": "0.5",
        "FMC_REQUEST_TIMEOUT": "4",
        "FMC_RETRIES": "5",
        "FMC_RETRY_BACKOFF": "0.1",
        "FMC_MAX_BACKOFF": "9",
        "FMC_PROCESS_BACKLOG": "yes",
        "FMC_REQUIRE_APPROVAL": "1",
        "FMC_LOG_LEVEL": "debug",
        "FMC_MESSAGE_PAGE_LIMIT": "3",
        "FMC_TASK_PAGE_LIMIT": "4",
        "FMC_MAX_TASKS_PER_CYCLE": "6",
        "FMC_HANDLER": "noop",
        "FMC_NOOP_REPLY": "Roger that.",
        "FMC_HANDLER_TIMEOUT": "2",
        "FMC_MODEL_PROVIDER": "flightplan",
        "FMC_MODEL_BASE_URL": "https://models.example/v1",
        "FMC_MODEL_API_KEY": "sk-env",
        "FMC_MODEL_ID": "env-model",
        "FMC_MODEL_TIMEOUT": "12",
        "FMC_SYSTEM_PROMPT": "Env prompt.",
    }
    config = load_agent_config(path=path, env=env)
    assert config.api_url == "http://env.test:4100"
    assert config.token == "env-token"
    assert config.agent_id == "agent-env"
    assert config.name == "env-agent"
    assert config.heartbeat_interval == 7.0
    assert config.poll_interval == 0.5
    assert config.request_timeout == 4.0
    assert config.retries == 5
    assert config.retry_backoff == 0.1
    assert config.max_backoff == 9.0
    assert config.process_backlog is True
    assert config.require_approval_for_tasks is True
    assert config.log_level == "DEBUG"
    assert config.message_page_limit == 3
    assert config.task_page_limit == 4
    assert config.max_tasks_per_cycle == 6
    assert config.handler.type == "noop"
    assert config.handler.noop_reply == "Roger that."
    assert config.handler.timeout == 2.0
    assert config.model.provider == "flightplan"
    assert config.model.base_url == "https://models.example/v1"
    assert config.model.api_key == "sk-env"
    assert config.model.model == "env-model"
    assert config.model.timeout == 12.0
    assert config.model.system_prompt == "Env prompt."


def test_overrides_beat_environment(tmp_path):
    path = _write(tmp_path, {"api_url": "http://file.test", "token": "file-token"})
    env = {"FMC_API_URL": "http://env.test", "FMC_AGENT_TOKEN": "env-token", "FMC_LOG_LEVEL": "DEBUG"}
    config = load_agent_config(
        path=path,
        env=env,
        overrides={
            "api_url": "http://override.test",
            "token": "override-token",
            "handler": "noop",
            "log_level": "WARNING",
            "name": "override-agent",
        },
    )
    assert config.api_url == "http://override.test"
    assert config.token == "override-token"
    assert config.handler.type == "noop"
    assert config.log_level == "WARNING"
    assert config.name == "override-agent"


def test_env_command_enables_command_handler():
    config = load_agent_config(env={"FMC_COMMAND": "python3 -c 'print(1)'"})
    assert config.handler.type == "command"
    assert config.handler.command == ["python3", "-c", "print(1)"]


def test_env_command_keeps_explicit_echo_handler(tmp_path):
    path = _write(tmp_path, {"handler": "echo"})
    config = load_agent_config(path=path, env={"FMC_COMMAND": "/bin/true"})
    assert config.handler.type == "echo"
    assert config.handler.command is None


def test_redacted_hides_secrets(tmp_path):
    path = _write(
        tmp_path,
        {
            "token": "fmc_abcdefgh1234",
            "handler": {"type": "command", "command": ["/usr/local/bin/agent", "--token", "secret-arg", "x"]},
            "model": {"base_url": "https://m.example/v1", "api_key": "sk-very-secret", "model": "m"},
        },
    )
    config = load_agent_config(path=path, env={})
    redacted = config.redacted()
    blob = json.dumps(redacted)
    assert redacted["token"] == "fmc_***1234"
    assert redacted["model"]["api_key"] == "***"
    assert redacted["handler"]["command"] == ["/usr/local/bin/agent", "...(3 args)"]
    assert "fmc_abcdefgh1234" not in blob
    assert "sk-very-secret" not in blob
    assert "secret-arg" not in blob


def test_redact_token_helper():
    assert redact_token(None) is None
    assert redact_token("fmc_abcdef1234") == "fmc_***1234"
    assert redact_token("opaque-token-9876") == "***9876"
    assert redact_token("abc") == "***"


def test_missing_explicit_files_raise(tmp_path):
    missing = tmp_path / "nope.json"
    with pytest.raises(ConfigError, match="not found"):
        load_agent_config(path=str(missing), env={})
    with pytest.raises(ConfigError, match="not found"):
        load_agent_config(env={"FMC_AGENT_CONFIG": str(missing)})


def test_default_file_missing_is_ok(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    config = load_agent_config(env={})
    assert config.config_path is None


def test_default_file_used_when_present(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    fmc_dir = tmp_path / ".config" / "fmc"
    fmc_dir.mkdir(parents=True)
    (fmc_dir / "agent.json").write_text(json.dumps({"token": "fmc_defaultfile1234", "agent_id": "a-1"}), encoding="utf-8")
    config = load_agent_config(env={})
    assert config.token == "fmc_defaultfile1234"
    assert config.agent_id == "a-1"
    assert config.config_path == str(fmc_dir / "agent.json")


@pytest.mark.parametrize(
    "payload, message",
    [
        ({"handler": {"type": "command"}}, "requires handler.command"),
        ({"handler": "shell"}, "unknown handler type"),
        ({"handler": "http"}, "requires model.base_url"),
        ({"handler": "http", "model": {"base_url": "https://m.example/v1"}}, "requires model.base_url"),
        ({"poll_interval": -1}, "poll_interval"),
        ({"heartbeat_interval": 0}, "heartbeat_interval"),
        ({"request_timeout": "fast"}, "request_timeout"),
        ({"log_level": "LOUD"}, "log_level"),
        ({"api_url": "ftp://mc.test"}, "http://"),
        ({"process_backlog": "maybe"}, "process_backlog"),
        ({"retries": "-1"}, "retries"),
        ({"handler": {"type": "command", "command": [], "timeout": 10}}, "requires handler.command"),
        ({"handler": {"type": "command", "command": ["/bin/true"], "timeout": 0}}, "handler.timeout"),
        ({"scopes": "admin"}, "scopes"),
        ({"handler": {"type": "echo", "command": 42}}, "handler.command"),
    ],
)
def test_invalid_config_values(tmp_path, payload, message):
    path = _write(tmp_path, payload)
    with pytest.raises(ConfigError, match=message):
        load_agent_config(path=path, env={})


def test_model_alias_handler_normalizes(tmp_path):
    path = _write(
        tmp_path,
        {"handler": "model", "model": {"base_url": "https://m.example/v1/", "model": "mm", "provider": "openai"}},
    )
    config = load_agent_config(path=path, env={})
    assert config.handler.type == "http"
    assert config.model.base_url == "https://m.example/v1"
    assert config.model.provider == "openai_compatible"


def test_invalid_json_and_non_object_files(tmp_path):
    bad = tmp_path / "bad.json"
    bad.write_text("{not json", encoding="utf-8")
    with pytest.raises(ConfigError, match="not valid JSON"):
        load_agent_config(path=str(bad), env={})
    array = tmp_path / "array.json"
    array.write_text("[1, 2]", encoding="utf-8")
    with pytest.raises(ConfigError, match="JSON object"):
        load_agent_config(path=str(array), env={})
