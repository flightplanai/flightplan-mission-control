"""Configuration loading for the FlightPlan Mission Control agent runtime.

Resolution order (later wins):
    built-in defaults -> agent config JSON file -> environment variables -> overrides

Secrets are never meant to be logged; use :meth:`AgentConfig.redacted` or the
helpers in :mod:`fmc_agent.log` when printing configuration.
"""
from __future__ import annotations

import copy
import json
import os
import shlex
import socket
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional

DEFAULT_API_URL = "http://localhost:4100"
DEFAULT_HEARTBEAT_INTERVAL = 15.0
DEFAULT_POLL_INTERVAL = 3.0
DEFAULT_REQUEST_TIMEOUT = 10.0
DEFAULT_RETRIES = 2
DEFAULT_RETRY_BACKOFF = 0.5
DEFAULT_MAX_BACKOFF = 30.0
DEFAULT_MODEL_TIMEOUT = 60.0
DEFAULT_HANDLER_TIMEOUT = 30.0
DEFAULT_NOOP_REPLY = "Acknowledged."
DEFAULT_PUSH_ENABLED = True
DEFAULT_PUSH_RECONNECT_MAX_SECONDS = 30.0
DEFAULT_SYSTEM_PROMPT = (
    "You are an autonomous agent working inside FlightPlan Mission Control. "
    "Answer chat messages and complete assigned tasks concisely and accurately. "
    "Reply with plain text only."
)
HANDLER_TYPES = ("echo", "noop", "http", "command", "cli")
AGENT_CONFIG_ENV = "FMC_AGENT_CONFIG"
AGENT_CONFIG_FILENAME = "agent.json"
LOG_LEVELS = ("CRITICAL", "ERROR", "WARNING", "INFO", "DEBUG")


class ConfigError(ValueError):
    """Raised when agent configuration is missing or invalid."""


def default_config_dir() -> Path:
    """Return ``$XDG_CONFIG_HOME/fmc`` (or ``~/.config/fmc``)."""
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg).expanduser() if xdg else Path.home() / ".config"
    return base / "fmc"


def default_agent_config_path() -> Path:
    return default_config_dir() / AGENT_CONFIG_FILENAME


def default_agent_name() -> str:
    host = socket.gethostname() or "local"
    return "agent-" + host.split(".")[0][:40]


@dataclass
class HandlerConfig:
    """How the runtime answers chat messages and tasks."""

    type: str = "echo"
    command: Optional[List[str]] = None
    timeout: float = DEFAULT_HANDLER_TIMEOUT
    cwd: Optional[str] = None
    noop_reply: str = DEFAULT_NOOP_REPLY


@dataclass
class ModelConfig:
    """OpenAI-compatible HTTP model endpoint (local server or FlightPlan)."""

    provider: str = ""
    base_url: str = ""
    api_key: str = ""
    model: str = ""
    timeout: float = DEFAULT_MODEL_TIMEOUT
    system_prompt: str = DEFAULT_SYSTEM_PROMPT
    temperature: Optional[float] = None
    input_price_per_m: float = 0.0
    output_price_per_m: float = 0.0


@dataclass
class AgentConfig:
    """Fully resolved runtime configuration."""

    api_url: str = DEFAULT_API_URL
    token: Optional[str] = None
    agent_id: Optional[str] = None
    name: str = field(default_factory=default_agent_name)
    config_path: Optional[str] = None
    heartbeat_interval: float = DEFAULT_HEARTBEAT_INTERVAL
    poll_interval: float = DEFAULT_POLL_INTERVAL
    request_timeout: float = DEFAULT_REQUEST_TIMEOUT
    retries: int = DEFAULT_RETRIES
    retry_backoff: float = DEFAULT_RETRY_BACKOFF
    max_backoff: float = DEFAULT_MAX_BACKOFF
    process_backlog: bool = False
    message_page_limit: int = 50
    task_page_limit: int = 50
    max_tasks_per_cycle: int = 5
    require_approval_for_tasks: bool = False
    push_enabled: bool = DEFAULT_PUSH_ENABLED
    push_reconnect_max_seconds: float = DEFAULT_PUSH_RECONNECT_MAX_SECONDS
    log_level: str = "INFO"
    scopes: List[str] = field(default_factory=list)
    role: Optional[str] = None
    run_events_enabled: bool = True
    memory_context_enabled: bool = True
    report_git: bool = False
    git_repo_path: Optional[str] = None
    auto_claim_unassigned: bool = False
    cli_tool: str = "claude"
    cli_binary: Optional[str] = None
    cli_allow_custom_binary: bool = False
    cli_workspace_root: str = ""
    cli_timeout_seconds: float = 600.0
    handler: HandlerConfig = field(default_factory=HandlerConfig)
    model: ModelConfig = field(default_factory=ModelConfig)

    # -- helpers ---------------------------------------------------------
    def redacted(self) -> Dict[str, Any]:
        """Return a JSON-safe view with every secret masked."""
        handler: Dict[str, Any] = {
            "type": self.handler.type,
            "timeout": self.handler.timeout,
            "cwd": self.handler.cwd,
            "noop_reply": self.handler.noop_reply,
        }
        if self.handler.command:
            head = self.handler.command[0]
            rest = len(self.handler.command) - 1
            handler["command"] = [head] + (["...(%d args)" % rest] if rest > 0 else [])
        return {
            "api_url": self.api_url,
            "agent_id": self.agent_id,
            "agent_name": self.name,
            "config_path": self.config_path,
            "token": redact_token(self.token),
            "heartbeat_interval": self.heartbeat_interval,
            "poll_interval": self.poll_interval,
            "request_timeout": self.request_timeout,
            "retries": self.retries,
            "retry_backoff": self.retry_backoff,
            "max_backoff": self.max_backoff,
            "process_backlog": self.process_backlog,
            "message_page_limit": self.message_page_limit,
            "task_page_limit": self.task_page_limit,
            "max_tasks_per_cycle": self.max_tasks_per_cycle,
            "require_approval_for_tasks": self.require_approval_for_tasks,
            "push_enabled": self.push_enabled,
            "push_reconnect_max_seconds": self.push_reconnect_max_seconds,
            "log_level": self.log_level,
            "scopes": list(self.scopes),
            "role": self.role,
            "run_events_enabled": self.run_events_enabled,
            "memory_context_enabled": self.memory_context_enabled,
            "report_git": self.report_git,
            "git_repo_path": self.git_repo_path,
            "handler": handler,
            "model": {
                "provider": self.model.provider,
                "base_url": self.model.base_url,
                "model": self.model.model,
                "api_key": ("***" if self.model.api_key else None),
                "timeout": self.model.timeout,
                "temperature": self.model.temperature,
            },
        }


def redact_token(token: Optional[str]) -> Optional[str]:
    """Mask a token while keeping its last four characters for identification."""
    if not token:
        return None
    token = str(token)
    if len(token) <= 4:
        return "***"
    return "fmc_***" + token[-4:] if token.startswith("fmc_") else "***" + token[-4:]


# ---------------------------------------------------------------------------
# Parsing helpers
# ---------------------------------------------------------------------------

def _first(*values: Any) -> Any:
    for value in values:
        if value is None:
            continue
        if isinstance(value, str) and value.strip() == "":
            continue
        return value
    return None


def _to_float(value: Any, name: str, minimum: Optional[float] = None) -> float:
    try:
        result = float(value)
    except (TypeError, ValueError):
        raise ConfigError("%s must be a number (got %r)" % (name, value))
    if result != result:  # NaN
        raise ConfigError("%s must be a number (got %r)" % (name, value))
    if minimum is not None and result < minimum:
        raise ConfigError("%s must be >= %s (got %s)" % (name, minimum, result))
    return result


def _to_int(value: Any, name: str, minimum: Optional[int] = None) -> int:
    if isinstance(value, bool):
        raise ConfigError("%s must be an integer (got %r)" % (name, value))
    try:
        result = int(str(value).strip())
    except (TypeError, ValueError):
        raise ConfigError("%s must be an integer (got %r)" % (name, value))
    if minimum is not None and result < minimum:
        raise ConfigError("%s must be >= %s (got %s)" % (name, minimum, result))
    return result


_TRUE = ("1", "true", "yes", "on")
_FALSE = ("0", "false", "no", "off", "")


def _to_bool(value: Any, name: str) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    text = str(value).strip().lower()
    if text in _TRUE:
        return True
    if text in _FALSE:
        return False
    raise ConfigError("%s must be a boolean (got %r)" % (name, value))


def _handler_source(data: Mapping[str, Any]) -> Dict[str, Any]:
    raw = data.get("handler")
    if isinstance(raw, str):
        return {"type": raw}
    if isinstance(raw, dict):
        return copy.deepcopy(raw)
    return {}


def _apply_env(data: Dict[str, Any], env: Mapping[str, str]) -> Dict[str, Any]:
    def envv(*names: str) -> Optional[str]:
        for name in names:
            value = env.get(name)
            if value is not None and str(value) != "":
                return str(value)
        return None

    mapping = {
        "api_url": envv("FMC_API_URL"),
        "token": envv("FMC_AGENT_TOKEN"),
        "agent_id": envv("FMC_AGENT_ID"),
        "agent_name": envv("FMC_AGENT_NAME"),
        "heartbeat_interval": envv("FMC_HEARTBEAT_INTERVAL"),
        "poll_interval": envv("FMC_POLL_INTERVAL"),
        "request_timeout": envv("FMC_REQUEST_TIMEOUT"),
        "retries": envv("FMC_RETRIES"),
        "retry_backoff": envv("FMC_RETRY_BACKOFF"),
        "max_backoff": envv("FMC_MAX_BACKOFF"),
        "process_backlog": envv("FMC_PROCESS_BACKLOG"),
        "require_approval_for_tasks": envv("FMC_REQUIRE_APPROVAL"),
        "push_enabled": envv("FMC_AGENT_PUSH_ENABLED"),
        "push_reconnect_max_seconds": envv(
            "FMC_AGENT_PUSH_RECONNECT_MAX_SECONDS", "FMC_PUSH_RECONNECT_MAX_SECONDS"
        ),
        "log_level": envv("FMC_LOG_LEVEL"),
        "message_page_limit": envv("FMC_MESSAGE_PAGE_LIMIT"),
        "task_page_limit": envv("FMC_TASK_PAGE_LIMIT"),
        "max_tasks_per_cycle": envv("FMC_MAX_TASKS_PER_CYCLE"),
        "run_events_enabled": envv("FMC_RUN_EVENTS_ENABLED"),
        "memory_context_enabled": envv("FMC_MEMORY_CONTEXT_ENABLED"),
        "report_git": envv("FMC_REPORT_GIT"),
        "git_repo_path": envv("FMC_GIT_REPO_PATH"),
        "model_provider": envv("FMC_MODEL_PROVIDER"),
        "model_base_url": envv("FMC_MODEL_BASE_URL"),
        "model_api_key": envv("FMC_MODEL_API_KEY"),
        "model_id": envv("FMC_MODEL_ID"),
        "model_timeout": envv("FMC_MODEL_TIMEOUT"),
        "system_prompt": envv("FMC_SYSTEM_PROMPT"),
        "auto_claim_unassigned": envv("FMC_AUTO_CLAIM_UNASSIGNED"),
        "cli_tool": envv("FMC_CLI_TOOL"),
        "cli_binary": envv("FMC_CLI_BINARY"),
        "cli_allow_custom_binary": envv("FMC_CLI_ALLOW_CUSTOM_BINARY"),
        "cli_workspace_root": envv("FMC_CLI_WORKSPACE_ROOT"),
        "cli_timeout_seconds": envv("FMC_CLI_TIMEOUT"),
        "model_input_price_per_m": envv("FMC_MODEL_INPUT_PRICE_PER_M"),
        "model_output_price_per_m": envv("FMC_MODEL_OUTPUT_PRICE_PER_M"),
    }
    for key, value in mapping.items():
        if value is not None:
            data[key] = value

    handler = _handler_source(data)
    handler_changed = False
    env_handler = envv("FMC_HANDLER", "FMC_HANDLER_TYPE")
    if env_handler is not None:
        handler["type"] = env_handler
        handler_changed = True
    env_command = envv("FMC_COMMAND")
    if env_command is not None:
        handler["command"] = env_command
        if "type" not in handler:
            handler["type"] = "command"
        handler_changed = True
    env_noop = envv("FMC_NOOP_REPLY")
    if env_noop is not None:
        handler["noop_reply"] = env_noop
        handler_changed = True
    env_handler_timeout = envv("FMC_HANDLER_TIMEOUT")
    if env_handler_timeout is not None:
        handler["timeout"] = env_handler_timeout
        handler_changed = True
    if handler_changed:
        data["handler"] = handler
    return data


def _apply_overrides(data: Dict[str, Any], overrides: Mapping[str, Any]) -> Dict[str, Any]:
    for key, value in overrides.items():
        if value is None:
            continue
        if key == "handler" and isinstance(value, str):
            handler = _handler_source(data)
            handler["type"] = value
            data["handler"] = handler
        elif key == "handler_command":
            handler = _handler_source(data)
            handler["command"] = value
            data["handler"] = handler
        elif key == "name":
            data["agent_name"] = value
        else:
            data[key] = value
    return data


def _parse_handler(data: Mapping[str, Any]) -> HandlerConfig:
    src = _handler_source(data)
    handler_type = str(src.get("type") or "echo").strip().lower()
    if handler_type == "model":
        handler_type = "http"
    if handler_type not in HANDLER_TYPES:
        raise ConfigError(
            "unknown handler type %r; expected one of: %s" % (handler_type, ", ".join(HANDLER_TYPES))
        )

    command = src.get("command")
    argv: Optional[List[str]] = None
    if command is not None:
        if isinstance(command, str):
            argv = shlex.split(command)
        elif isinstance(command, (list, tuple)):
            argv = [str(part) for part in command]
        else:
            raise ConfigError("handler.command must be a string or a list of strings")
        if not argv:
            argv = None
    if handler_type == "command" and not argv:
        raise ConfigError(
            "handler type 'command' requires handler.command "
            "(an argv list or string; it is executed without a shell)"
        )

    timeout = _to_float(src.get("timeout", DEFAULT_HANDLER_TIMEOUT), "handler.timeout", minimum=0.1)
    cwd = src.get("cwd")
    cwd = str(cwd) if cwd else None
    noop_reply = str(src.get("noop_reply") or DEFAULT_NOOP_REPLY)
    return HandlerConfig(
        type=handler_type,
        command=argv if handler_type == "command" else None,
        timeout=timeout,
        cwd=cwd,
        noop_reply=noop_reply,
    )


def _parse_model(data: Mapping[str, Any]) -> ModelConfig:
    raw_model = data.get("model")
    src: Dict[str, Any] = raw_model if isinstance(raw_model, dict) else {}
    provider = str(_first(src.get("provider"), data.get("model_provider")) or "").strip().lower()
    if provider in ("openai", "open-ai", "openai-compatible", "local", "ollama"):
        provider = "openai_compatible"
    base_url = str(_first(src.get("base_url"), data.get("model_base_url")) or "").strip().rstrip("/")
    if not provider and base_url:
        provider = "openai_compatible"
    api_key = str(_first(src.get("api_key"), data.get("model_api_key")) or "")
    model_name = str(
        _first(src.get("model"), src.get("id"), src.get("name"), data.get("model_id"), data.get("model_name"))
        or ""
    ).strip()
    timeout = _to_float(
        _first(src.get("timeout"), data.get("model_timeout"), DEFAULT_MODEL_TIMEOUT),
        "model.timeout",
        minimum=0.1,
    )
    system_prompt = str(
        _first(src.get("system_prompt"), data.get("system_prompt"), DEFAULT_SYSTEM_PROMPT)
    )
    temperature_raw = src.get("temperature", data.get("model_temperature"))
    temperature = None
    if temperature_raw is not None and temperature_raw != "":
        temperature = _to_float(temperature_raw, "model.temperature", minimum=0.0)
    return ModelConfig(
        provider=provider,
        base_url=base_url,
        api_key=api_key,
        model=model_name,
        timeout=timeout,
        system_prompt=system_prompt,
        temperature=temperature,
        input_price_per_m=_to_float(_first(src.get("input_price_per_m"), data.get("model_input_price_per_m"), 0.0), "model.input_price_per_m", minimum=0.0),
        output_price_per_m=_to_float(_first(src.get("output_price_per_m"), data.get("model_output_price_per_m"), 0.0), "model.output_price_per_m", minimum=0.0),
    )


def build_config_from_dict(data: Mapping[str, Any], config_path: Optional[str] = None) -> AgentConfig:
    """Validate a raw (already merged) config mapping and return :class:`AgentConfig`."""
    api_url = str(data.get("api_url") or DEFAULT_API_URL).strip().rstrip("/")
    if not api_url.startswith(("http://", "https://")):
        raise ConfigError("api_url must start with http:// or https:// (got %r)" % api_url)

    token = _first(data.get("token"))
    token = str(token).strip() if token is not None else None
    agent_id = _first(data.get("agent_id"))
    agent_id = str(agent_id).strip() if agent_id is not None else None
    name = str(_first(data.get("agent_name"), data.get("name"), default_agent_name()))

    heartbeat_interval = _to_float(
        data.get("heartbeat_interval", DEFAULT_HEARTBEAT_INTERVAL), "heartbeat_interval", minimum=0.1
    )
    poll_interval = _to_float(data.get("poll_interval", DEFAULT_POLL_INTERVAL), "poll_interval", minimum=0.05)
    request_timeout = _to_float(
        data.get("request_timeout", DEFAULT_REQUEST_TIMEOUT), "request_timeout", minimum=0.1
    )
    retries = _to_int(data.get("retries", DEFAULT_RETRIES), "retries", minimum=0)
    retry_backoff = _to_float(data.get("retry_backoff", DEFAULT_RETRY_BACKOFF), "retry_backoff", minimum=0.0)
    max_backoff = _to_float(data.get("max_backoff", DEFAULT_MAX_BACKOFF), "max_backoff", minimum=0.1)
    process_backlog = _to_bool(data.get("process_backlog", False), "process_backlog")
    require_approval = _to_bool(
        data.get("require_approval_for_tasks", False), "require_approval_for_tasks"
    )
    push_enabled = _to_bool(data.get("push_enabled", DEFAULT_PUSH_ENABLED), "push_enabled")
    push_reconnect_max = _to_float(
        data.get("push_reconnect_max_seconds", DEFAULT_PUSH_RECONNECT_MAX_SECONDS),
        "push_reconnect_max_seconds",
        minimum=0.1,
    )
    log_level = str(data.get("log_level") or "INFO").upper()
    if log_level not in LOG_LEVELS:
        raise ConfigError("invalid log_level %r; expected one of: %s" % (log_level, ", ".join(LOG_LEVELS)))
    message_page_limit = _to_int(data.get("message_page_limit", 50), "message_page_limit", minimum=1)
    task_page_limit = _to_int(data.get("task_page_limit", 50), "task_page_limit", minimum=1)
    max_tasks_per_cycle = _to_int(data.get("max_tasks_per_cycle", 5), "max_tasks_per_cycle", minimum=1)
    run_events_enabled = _to_bool(data.get("run_events_enabled", True), "run_events_enabled")
    memory_context_enabled = _to_bool(
        data.get("memory_context_enabled", True), "memory_context_enabled"
    )
    report_git = _to_bool(data.get("report_git", False), "report_git")
    raw_git_repo = _first(data.get("git_repo_path"))
    git_repo_path = str(raw_git_repo).strip() if raw_git_repo is not None else ""
    git_repo_path = git_repo_path or (os.getcwd() if report_git else None)

    role_raw = _first(data.get("role"))
    role = str(role_raw).strip() if role_raw and str(role_raw).strip() else None

    scopes_raw = data.get("scopes") or []
    if not isinstance(scopes_raw, (list, tuple)):
        raise ConfigError("scopes must be a list of strings")
    scopes = [str(scope) for scope in scopes_raw]

    handler = _parse_handler(data)
    model = _parse_model(data)
    if handler.type == "http" and not (model.base_url and model.model):
        raise ConfigError(
            "handler 'http' requires model.base_url and model.model "
            "(set them in the agent config or via FMC_MODEL_BASE_URL / FMC_MODEL_ID)"
        )

    return AgentConfig(
        api_url=api_url,
        token=token,
        agent_id=agent_id,
        name=name,
        config_path=config_path,
        heartbeat_interval=heartbeat_interval,
        poll_interval=poll_interval,
        request_timeout=request_timeout,
        retries=retries,
        retry_backoff=retry_backoff,
        max_backoff=max_backoff,
        process_backlog=process_backlog,
        message_page_limit=message_page_limit,
        task_page_limit=task_page_limit,
        max_tasks_per_cycle=max_tasks_per_cycle,
        require_approval_for_tasks=require_approval,
        push_enabled=push_enabled,
        push_reconnect_max_seconds=push_reconnect_max,
        log_level=log_level,
        scopes=scopes,
        role=role,
        run_events_enabled=run_events_enabled,
        memory_context_enabled=memory_context_enabled,
        report_git=report_git,
        git_repo_path=git_repo_path,
        auto_claim_unassigned=_to_bool(data.get("auto_claim_unassigned", False), "auto_claim_unassigned"),
        cli_tool=str(_first(data.get("cli_tool"), "claude")).strip().lower(),
        cli_binary=(str(data["cli_binary"]).strip() if data.get("cli_binary") else None),
        cli_allow_custom_binary=_to_bool(data.get("cli_allow_custom_binary", False), "cli_allow_custom_binary"),
        cli_workspace_root=str(data.get("cli_workspace_root") or "").strip(),
        cli_timeout_seconds=_to_float(data.get("cli_timeout_seconds", 600.0), "cli_timeout_seconds", minimum=1.0),
        handler=handler,
        model=model,
    )


def _read_config_file(path: Path) -> Dict[str, Any]:
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except FileNotFoundError:
        raise ConfigError("agent config file not found: %s" % path)
    except json.JSONDecodeError as exc:
        raise ConfigError("agent config file %s is not valid JSON: %s" % (path, exc.msg))
    except OSError as exc:
        raise ConfigError("cannot read agent config file %s: %s" % (path, exc))
    if not isinstance(data, dict):
        raise ConfigError("agent config file %s must contain a JSON object" % path)
    return data


def load_agent_config(
    path: Optional[str] = None,
    env: Optional[Mapping[str, str]] = None,
    overrides: Optional[Mapping[str, Any]] = None,
) -> AgentConfig:
    """Load and validate the agent configuration.

    ``path`` (or ``FMC_AGENT_CONFIG``) must exist when given explicitly. When
    neither is set the default ``~/.config/fmc/agent.json`` is used if present;
    otherwise environment variables alone are enough.
    """
    env = os.environ if env is None else env
    data: Dict[str, Any] = {}
    config_path: Optional[str] = None

    explicit = path or env.get(AGENT_CONFIG_ENV)
    if explicit:
        config_file = Path(explicit).expanduser()
        if not config_file.exists():
            raise ConfigError("agent config file not found: %s" % config_file)
        data = _read_config_file(config_file)
        config_path = str(config_file)
    else:
        default_file = default_agent_config_path()
        if default_file.exists():
            data = _read_config_file(default_file)
            config_path = str(default_file)

    data = copy.deepcopy(data)
    _apply_env(data, env)
    if overrides:
        _apply_overrides(data, overrides)
    return build_config_from_dict(data, config_path=config_path)
