"""CLI configuration stored at ``~/.config/fmc/config.json`` (mode 0600)."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Mapping, Optional

from fmc_agent.config import DEFAULT_API_URL, ConfigError, default_agent_config_path, default_config_dir, redact_token
from fmc_agent.store import read_json_dict, write_private_json

CLI_CONFIG_ENV = "FMC_CONFIG"
CLI_CONFIG_FILENAME = "config.json"


def default_cli_config_path() -> Path:
    return default_config_dir() / CLI_CONFIG_FILENAME


def resolve_cli_config_path(
    explicit: Optional[str] = None, env: Optional[Mapping[str, str]] = None
) -> Path:
    env = os.environ if env is None else env
    value = explicit or env.get(CLI_CONFIG_ENV)
    return Path(value).expanduser() if value else default_cli_config_path()


@dataclass
class CliConfig:
    api_url: str = DEFAULT_API_URL
    token: Optional[str] = None
    email: Optional[str] = None
    agent_config: Optional[str] = None
    path: Optional[str] = None

    def redacted(self) -> Dict[str, Any]:
        return {
            "api_url": self.api_url,
            "email": self.email,
            "token": redact_token(self.token),
            "agent_config": self.agent_config,
            "path": self.path,
        }


def load_cli_config(
    path: Optional[str] = None, env: Optional[Mapping[str, str]] = None
) -> CliConfig:
    """Load the CLI config; a missing file is treated as empty defaults."""
    env = os.environ if env is None else env
    resolved = resolve_cli_config_path(path, env)
    cfg = CliConfig(path=str(resolved))
    if not resolved.exists():
        return cfg
    try:
        data = read_json_dict(resolved)
    except json.JSONDecodeError as exc:
        raise ConfigError("config file %s is not valid JSON: %s" % (resolved, exc.msg))
    except ValueError as exc:
        raise ConfigError("config file %s is invalid: %s" % (resolved, exc))
    except OSError as exc:
        raise ConfigError("cannot read config file %s: %s" % (resolved, exc))

    api_url = data.get("api_url")
    if isinstance(api_url, str) and api_url.strip():
        cfg.api_url = api_url.strip().rstrip("/")
    token = data.get("token")
    if token:
        cfg.token = str(token)
    email = data.get("email")
    if email:
        cfg.email = str(email)
    agent_config = data.get("agent_config")
    if agent_config:
        cfg.agent_config = str(agent_config)
    return cfg


def save_cli_config(cfg: CliConfig, path: Optional[str] = None) -> Path:
    """Persist the CLI config with file mode 0600."""
    if path:
        target = Path(path).expanduser()
    elif cfg.path:
        target = Path(cfg.path).expanduser()
    else:
        target = default_cli_config_path()
    data: Dict[str, Any] = {"api_url": cfg.api_url}
    if cfg.token:
        data["token"] = cfg.token
    if cfg.email:
        data["email"] = cfg.email
    if cfg.agent_config:
        data["agent_config"] = cfg.agent_config
    written = write_private_json(target, data)
    cfg.path = str(written)
    return written


def normalize_api_url(value: str) -> str:
    url = str(value or "").strip().rstrip("/")
    if not url.startswith(("http://", "https://")):
        raise ConfigError("api_url must start with http:// or https:// (got %r)" % url)
    return url


def resolve_api_url(
    cfg: Optional[CliConfig], explicit: Optional[str] = None, env: Optional[Mapping[str, str]] = None
) -> str:
    env = os.environ if env is None else env
    for candidate in (explicit, env.get("FMC_API_URL"), cfg.api_url if cfg else None, DEFAULT_API_URL):
        if candidate and str(candidate).strip():
            return normalize_api_url(candidate)
    return DEFAULT_API_URL


def resolve_user_token(
    cfg: Optional[CliConfig], explicit: Optional[str] = None, env: Optional[Mapping[str, str]] = None
) -> Optional[str]:
    env = os.environ if env is None else env
    for candidate in (explicit, env.get("FMC_TOKEN"), cfg.token if cfg else None):
        if candidate and str(candidate).strip():
            return str(candidate).strip()
    return None


def resolve_agent_config_path(
    cfg: Optional[CliConfig], explicit: Optional[str] = None, env: Optional[Mapping[str, str]] = None
) -> Path:
    env = os.environ if env is None else env
    for candidate in (explicit, env.get("FMC_AGENT_CONFIG"), cfg.agent_config if cfg else None):
        if candidate and str(candidate).strip():
            return Path(str(candidate)).expanduser()
    return default_agent_config_path()
