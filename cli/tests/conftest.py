import os
import sys
from pathlib import Path

import pytest

CLI_ROOT = Path(__file__).resolve().parents[1]
AGENT_ROOT = CLI_ROOT.parent / "agent"
for location in (str(CLI_ROOT), str(AGENT_ROOT)):
    if location not in sys.path:
        sys.path.insert(0, location)

from fmc_agent.log import clear_secrets  # noqa: E402


@pytest.fixture(autouse=True)
def _isolate_environment(tmp_path, monkeypatch):
    """Fake HOME plus a clean FMC_* environment for every test."""
    home = tmp_path / "_home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    for key in list(os.environ):
        if key.startswith("FMC_"):
            monkeypatch.delenv(key, raising=False)
    clear_secrets()
    yield
    clear_secrets()


@pytest.fixture
def home():
    return Path(os.environ["HOME"])
