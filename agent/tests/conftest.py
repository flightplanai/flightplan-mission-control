import os
import sys
from pathlib import Path

import pytest

AGENT_ROOT = Path(__file__).resolve().parents[1]
if str(AGENT_ROOT) not in sys.path:
    sys.path.insert(0, str(AGENT_ROOT))

from fmc_agent.config import AgentConfig, HandlerConfig, ModelConfig  # noqa: E402
from fmc_agent.log import clear_secrets  # noqa: E402


@pytest.fixture(autouse=True)
def _reset_registered_secrets():
    clear_secrets()
    yield
    clear_secrets()


@pytest.fixture(autouse=True)
def _isolate_environment(tmp_path, monkeypatch):
    """Keep tests hermetic: fake HOME and drop ambient FMC_* variables."""
    home = tmp_path / "_home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    for key in list(os.environ):
        if key.startswith("FMC_"):
            monkeypatch.delenv(key, raising=False)
    yield


@pytest.fixture
def make_config():
    """Factory for AgentConfig objects pointed at the in-memory fake API."""

    def _make(**kwargs):
        base = {
            "api_url": "http://mc.test",
            "token": "fmc_test_token_1234",
            "agent_id": "agent-1",
            "name": "test-agent",
            "heartbeat_interval": 1.0,
            "poll_interval": 1.0,
            "request_timeout": 2.0,
            "retries": 0,
            "retry_backoff": 0.5,
            "max_backoff": 8.0,
            "process_backlog": True,
        }
        handler = kwargs.pop("handler", None) or HandlerConfig(type="echo")
        model = kwargs.pop("model", None) or ModelConfig()
        base.update(kwargs)
        return AgentConfig(handler=handler, model=model, **base)

    return _make
