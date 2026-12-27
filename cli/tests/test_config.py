import json
from pathlib import Path

import pytest

from fmc_agent.config import ConfigError
from fmc_agent.store import file_mode
from fmc_cli.config import (
    CliConfig,
    default_cli_config_path,
    load_cli_config,
    normalize_api_url,
    resolve_agent_config_path,
    resolve_api_url,
    resolve_cli_config_path,
    resolve_user_token,
    save_cli_config,
)
from fmc_cli.main import main


def test_default_config_path_uses_home(home):
    assert default_cli_config_path() == home / ".config" / "fmc" / "config.json"


def test_load_missing_file_returns_defaults(home):
    cfg = load_cli_config(env={})
    assert cfg.api_url == "http://localhost:4100"
    assert cfg.token is None
    assert cfg.email is None
    assert cfg.agent_config is None
    assert cfg.path == str(home / ".config" / "fmc" / "config.json")


def test_load_invalid_json_raises(home):
    path = home / ".config" / "fmc" / "config.json"
    path.parent.mkdir(parents=True)
    path.write_text("{oops", encoding="utf-8")
    with pytest.raises(ConfigError, match="not valid JSON"):
        load_cli_config(env={})


def test_load_non_object_json_raises(home):
    path = home / ".config" / "fmc" / "config.json"
    path.parent.mkdir(parents=True)
    path.write_text('["x"]', encoding="utf-8")
    with pytest.raises(ConfigError, match="invalid"):
        load_cli_config(env={})


def test_save_and_load_roundtrip_is_0600(home, tmp_path):
    cfg = CliConfig(api_url="http://mc.test:4100", token="user-token-abc", email="a@b.c", agent_config="/tmp/agent.json")
    saved = save_cli_config(cfg)
    assert saved == home / ".config" / "fmc" / "config.json"
    assert file_mode(saved) == 0o600
    assert file_mode(saved.parent) == 0o700
    assert json.loads(saved.read_text()) == {
        "api_url": "http://mc.test:4100",
        "agent_config": "/tmp/agent.json",
        "email": "a@b.c",
        "token": "user-token-abc",
    }
    loaded = load_cli_config(env={})
    assert loaded.api_url == "http://mc.test:4100"
    assert loaded.token == "user-token-abc"
    assert loaded.email == "a@b.c"
    assert loaded.agent_config == "/tmp/agent.json"


def test_redacted_hides_token():
    cfg = CliConfig(api_url="http://x", token="user-token-abcdef", email="a@b.c")
    redacted = cfg.redacted()
    assert redacted["token"] == "***cdef"
    assert "user-token-abcdef" not in json.dumps(redacted)


def test_config_path_precedence(tmp_path):
    explicit = tmp_path / "explicit.json"
    env_path = tmp_path / "env.json"
    assert resolve_cli_config_path(str(explicit), {"FMC_CONFIG": str(env_path)}) == explicit
    assert resolve_cli_config_path(None, {"FMC_CONFIG": str(env_path)}) == env_path
    assert resolve_cli_config_path(None, {}) == default_cli_config_path()


def test_api_url_precedence_and_validation():
    cfg = CliConfig(api_url="http://cfg.test:4100")
    assert resolve_api_url(cfg, "http://explicit.test/", {"FMC_API_URL": "http://env.test"}) == "http://explicit.test"
    assert resolve_api_url(cfg, None, {"FMC_API_URL": "http://env.test/"}) == "http://env.test"
    assert resolve_api_url(cfg, None, {}) == "http://cfg.test:4100"
    assert resolve_api_url(CliConfig(api_url=""), None, {}) == "http://localhost:4100"
    with pytest.raises(ConfigError, match="http://"):
        normalize_api_url("mc.test")


def test_token_precedence():
    cfg = CliConfig(token="cfg-token")
    assert resolve_user_token(cfg, "explicit-token", {"FMC_TOKEN": "env-token"}) == "explicit-token"
    assert resolve_user_token(cfg, None, {"FMC_TOKEN": "env-token"}) == "env-token"
    assert resolve_user_token(cfg, None, {}) == "cfg-token"
    assert resolve_user_token(CliConfig(), None, {}) is None


def test_agent_config_path_precedence(tmp_path):
    cfg = CliConfig(agent_config="/cfg/agent.json")
    assert resolve_agent_config_path(cfg, "/explicit/a.json", {"FMC_AGENT_CONFIG": "/env/a.json"}) == Path("/explicit/a.json")
    assert resolve_agent_config_path(cfg, None, {"FMC_AGENT_CONFIG": "/env/a.json"}) == Path("/env/a.json")
    assert resolve_agent_config_path(cfg, None, {}) == Path("/cfg/agent.json")
    default = resolve_agent_config_path(CliConfig(), None, {})
    assert default.name == "agent.json"


# -- fmc init ---------------------------------------------------------------

def test_init_writes_private_config(home, capsys):
    code = main(["init", "--api-url", "http://mc.local:4100/"], env={})
    assert code == 0
    path = home / ".config" / "fmc" / "config.json"
    assert path.exists()
    assert file_mode(path) == 0o600
    assert file_mode(path.parent) == 0o700
    assert json.loads(path.read_text()) == {"api_url": "http://mc.local:4100"}
    out = capsys.readouterr().out
    assert "Wrote %s (mode 0600)" % path in out
    assert "API URL: http://mc.local:4100" in out
    assert "fmc login" in out


def test_init_uses_env_api_url(home):
    code = main(["init"], env={"FMC_API_URL": "http://env.example:4100"})
    assert code == 0
    data = json.loads((home / ".config" / "fmc" / "config.json").read_text())
    assert data["api_url"] == "http://env.example:4100"


def test_init_custom_path_via_flag_and_env(tmp_path):
    custom = tmp_path / "conf" / "fmc.json"
    assert main(["init", "--config", str(custom), "--token", "user-token-1"], env={}) == 0
    assert file_mode(custom) == 0o600
    assert json.loads(custom.read_text()) == {"api_url": "http://localhost:4100", "token": "user-token-1"}

    env_path = tmp_path / "env" / "fmc.json"
    assert main(["init"], env={"FMC_CONFIG": str(env_path)}) == 0
    assert env_path.exists()


def test_init_refuses_overwrite_without_force_and_preserves_token(home, capsys):
    assert main(["init", "--token", "user-token-original"], env={}) == 0
    capsys.readouterr()

    code = main(["init"], env={})
    assert code == 1
    assert "already exists" in capsys.readouterr().err

    code = main(["init", "--force", "--api-url", "http://new.test:4100"], env={})
    assert code == 0
    data = json.loads((home / ".config" / "fmc" / "config.json").read_text())
    assert data == {"api_url": "http://new.test:4100", "token": "user-token-original"}
    assert file_mode(home / ".config" / "fmc" / "config.json") == 0o600

    assert main(["init", "--force", "--token", "user-token-new"], env={}) == 0
    data = json.loads((home / ".config" / "fmc" / "config.json").read_text())
    assert data["token"] == "user-token-new"


def test_init_force_repairs_invalid_existing_config(home, capsys):
    path = home / ".config" / "fmc" / "config.json"
    path.parent.mkdir(parents=True)
    path.write_text("{broken", encoding="utf-8")
    assert main(["init"], env={}) == 1
    assert "already exists" in capsys.readouterr().err

    assert main(["init", "--force"], env={"FMC_API_URL": "http://repaired.example:4100"}) == 0
    assert json.loads(path.read_text()) == {"api_url": "http://repaired.example:4100"}
    assert file_mode(path) == 0o600


def test_init_rejects_invalid_api_url(home, capsys):
    code = main(["init", "--api-url", "mc.local"], env={})
    assert code == 2
    assert "error: api_url must start with http:// or https://" in capsys.readouterr().err
    assert not (home / ".config" / "fmc" / "config.json").exists()


def test_init_requires_subcommand(capsys):
    with pytest.raises(SystemExit) as info:
        main([], env={})
    assert info.value.code == 2
