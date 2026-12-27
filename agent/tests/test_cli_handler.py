"""Tests for CliAgentHandler using fake local Python executables (no cloud calls)."""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import pytest

from fmc_agent.config import load_agent_config
from fmc_agent.handlers import HandlerError, build_handler
from fmc_agent.cli_handler import CliAgentHandler, _redact


def _make_script(tmp_path: Path, body: str, name: str = "fake_cli.py") -> str:
    script = tmp_path / name
    script.write_text(f"#!{sys.executable}\nimport os, sys, time, json\n{body}\n", encoding="utf-8")
    script.chmod(0o755)
    return str(script)


def _make_config(tmp_path: Path, script: str, tool: str = "claude", **extra):
    env = {
        "FMC_HANDLER_TYPE": "cli",
        "FMC_CLI_TOOL": tool,
        "FMC_CLI_BINARY": script,
        "FMC_CLI_ALLOW_CUSTOM_BINARY": "true",
        "FMC_CLI_WORKSPACE_ROOT": str(tmp_path),
        "FMC_CLI_TIMEOUT": "15",
    }
    env.update({k: str(v) for k, v in extra.items()})
    return load_agent_config(path=None, env=env, overrides={"token": "t", "agent_id": "a1"})


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


@pytest.mark.parametrize(
    "tool,expected_prefix",
    [
        ("claude", ["-p"]),
        ("codex", ["exec", "--skip-git-repo-check"]),
        ("hermes", ["-z"]),
    ],
)
def test_argv_flags_and_no_shell_injection(tmp_path, tool, expected_prefix):
    marker = tmp_path / "pwned_marker"
    payload = f"Do the thing; $(touch {marker}) && `touch {marker}` ; rm -rf /"
    # Fake CLI echoes its JSON argv list on stdout.
    script = _make_script(tmp_path, "print(json.dumps(sys.argv[1:]))\n")
    cfg = _make_config(tmp_path, script, tool=tool)
    handler = CliAgentHandler()
    assert handler.name == "cli"
    assert isinstance(handler, CliAgentHandler)
    assert isinstance(build_handler(cfg), CliAgentHandler)

    res = handler.handle_task({"title": payload, "description": "desc line"}, cfg)
    argv = json.loads(res.text)
    # Prompt is title + "\n\n" + description as ONE literal argv element.
    expected_prompt = payload + "\n\n" + "desc line"
    assert argv == expected_prefix + [expected_prompt]
    assert not marker.exists()

    # handle_message uses message['body'] as one literal prompt element.
    msg_payload = f"hello $(touch {marker})"
    res_msg = handler.handle_message({"body": msg_payload}, cfg)
    assert json.loads(res_msg.text) == expected_prefix + [msg_payload]
    assert not marker.exists()


def test_progress_streaming_redacts_secrets_and_isolates_callback_errors(tmp_path):
    script = _make_script(
        tmp_path,
        (
            "for i in range(3):\n"
            "    print(f'progress-{i}', flush=True)\n"
            "    time.sleep(0.05)\n"
            "print('token is sk-abcdef1234567890XYZ and fmc_live_abcdef123456', flush=True)\n"
        ),
    )
    cfg = _make_config(tmp_path, script)
    handler = CliAgentHandler()
    seen = []

    def flaky_cb(line):
        seen.append(line)
        raise RuntimeError("telemetry boom must not kill handler")

    handler.set_progress_callback(flaky_cb)
    res = handler.handle_task({"title": "stream", "description": ""}, cfg)
    assert seen[:3] == ["progress-0", "progress-1", "progress-2"]
    assert len(seen) == 4
    assert "sk-abcdef1234567890XYZ" not in seen[3]
    assert "fmc_live_abcdef123456" not in seen[3]
    assert "[redacted]" in seen[3]
    # Final result text is also redacted.
    assert "sk-abcdef1234567890XYZ" not in res.text
    assert "fmc_live_abcdef123456" not in res.text
    assert res.usage is None

    # Clearing callback stops emissions cleanly; non-secret raw token absent from callback.
    handler.set_progress_callback(None)
    assert handler._progress_cb is None
    seen.clear()
    handler.handle_message({"body": "again"}, cfg)
    assert seen == []

    # _redact unit coverage for every documented pattern.
    red = _redact("fmc_abcDEF123-_ sk-12345678 ghp_1234567890abcdef Bearer abcdefghijkl.123")
    assert "fmc_abcDEF123-_" not in red
    assert "sk-12345678" not in red
    assert "ghp_1234567890abcdef" not in red
    assert "abcdefghijkl.123" not in red
    assert red.count("[redacted]") == 4


def test_timeout_kills_process_group_and_raises_in_under_5s(tmp_path):
    pidfile = tmp_path / "pids.json"
    script = _make_script(
        tmp_path,
        (
            "import subprocess\n"
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\n"
            f"open({str(pidfile)!r}, 'w').write(json.dumps([os.getpid(), child.pid]))\n"
            "time.sleep(30)\n"
        ),
    )
    cfg = _make_config(tmp_path, script, FMC_CLI_TIMEOUT="1")
    handler = CliAgentHandler()
    start = time.monotonic()
    with pytest.raises(HandlerError) as exc_info:
        handler.handle_task({"title": "sleep forever", "description": ""}, cfg)
    elapsed = time.monotonic() - start
    assert "timed out" in str(exc_info.value)
    assert elapsed < 5.0

    assert pidfile.exists()
    pids = json.loads(pidfile.read_text())
    # Both the direct child and its spawned grandchild (process group) must die.
    deadline = time.monotonic() + 3.0
    while time.monotonic() < deadline and any(_pid_alive(p) for p in pids):
        time.sleep(0.05)
    assert not any(_pid_alive(p) for p in pids)


def test_nonzero_exit_raises_handler_error_with_scrubbed_snippet(tmp_path):
    secret = "ghp_1234567890abcdefXYZ"
    script = _make_script(
        tmp_path,
        (
            f"print('boom failed with token {secret}', flush=True)\n"
            "sys.exit(7)\n"
        ),
    )
    cfg = _make_config(tmp_path, script)
    handler = CliAgentHandler()
    with pytest.raises(HandlerError) as exc_info:
        handler.handle_task({"title": "fail", "description": ""}, cfg)
    msg = str(exc_info.value)
    assert "7" in msg
    assert secret not in msg
    assert "[redacted]" in msg


def test_child_env_scrubs_fmc_and_secret_vars(tmp_path, monkeypatch):
    monkeypatch.setenv("FMC_AGENT_TOKEN", "fmc_supersecrettoken_0123456789abcdef")
    monkeypatch.setenv("FMC_TOKEN", "fmc_anothersecrettoken_0123456789abcdef")
    monkeypatch.setenv("FMC_MODEL_API_KEY", "sk-modelkey1234567890")
    monkeypatch.setenv("OPENAI_API_KEY", "sk-openaikey1234567890")
    monkeypatch.setenv("GITHUB_TOKEN", "ghp_1234567890abcdefGHIJ")
    script = _make_script(
        tmp_path,
        (
            "keys = ['FMC_AGENT_TOKEN', 'FMC_TOKEN', 'FMC_MODEL_API_KEY', 'OPENAI_API_KEY', 'GITHUB_TOKEN']\n"
            "print(','.join(os.environ.get(k, 'MISSING') for k in keys))\n"
            "print('PATH present:', 'PATH' in os.environ)\n"
        ),
    )
    cfg = _make_config(tmp_path, script)
    handler = CliAgentHandler()
    res = handler.handle_task({"title": "env check", "description": ""}, cfg)
    assert "fmc_supersecrettoken" not in res.text
    assert "fmc_anothersecrettoken" not in res.text
    assert "sk-modelkey" not in res.text
    assert "sk-openaikey" not in res.text
    assert "ghp_1234567890abcdef" not in res.text
    assert "MISSING,MISSING,MISSING,MISSING,MISSING" in res.text


def test_rejects_unsupported_tools_and_missing_binaries(tmp_path, monkeypatch):
    # Never executes bash/sh/python as the target tool even with a custom binary.
    marker = tmp_path / "bash_ran"
    script = _make_script(tmp_path, f"open({str(marker)!r}, 'w').write('ran')\n")
    for bad in ("bash", "sh", "python", "python3", "zsh"):
        cfg = _make_config(tmp_path, script, tool=bad)
        handler = CliAgentHandler()
        with pytest.raises(HandlerError, match="unsupported cli_tool"):
            handler.handle_task({"title": "hi", "description": ""}, cfg)
    assert not marker.exists()

    # Nonexistent custom binary path -> HandlerError.
    cfg_missing = _make_config(tmp_path, str(tmp_path / "does-not-exist"))
    with pytest.raises(HandlerError):
        CliAgentHandler().handle_task({"title": "hi"}, cfg_missing)

    # Non-executable custom binary file -> HandlerError.
    nonexec = tmp_path / "not_exec"
    nonexec.write_text("#!/bin/sh\n", encoding="utf-8")
    nonexec.chmod(0o644)
    cfg_nonexec = _make_config(tmp_path, str(nonexec))
    with pytest.raises(HandlerError):
        CliAgentHandler().handle_task({"title": "hi"}, cfg_nonexec)

    # cli_allow_custom_binary=False ignores cli_binary and searches PATH only.
    empty_bin_dir = tmp_path / "empty_bin"
    empty_bin_dir.mkdir()
    monkeypatch.setenv("PATH", str(empty_bin_dir))
    env = {
        "FMC_HANDLER_TYPE": "cli",
        "FMC_CLI_TOOL": "claude",
        "FMC_CLI_BINARY": script,
        "FMC_CLI_ALLOW_CUSTOM_BINARY": "false",
    }
    cfg_no_custom = load_agent_config(path=None, env=env, overrides={"token": "t", "agent_id": "a1"})
    with pytest.raises(HandlerError, match="not found on PATH"):
        CliAgentHandler().handle_task({"title": "hi"}, cfg_no_custom)


def test_workspace_cwd_comes_from_operator_config_only(tmp_path):
    ws = tmp_path / "workspace"
    ws.mkdir()
    other = tmp_path / "task_supplied"
    other.mkdir()
    script = _make_script(tmp_path, "print(os.path.realpath(os.getcwd()))\n")
    cfg = _make_config(tmp_path, script, FMC_CLI_WORKSPACE_ROOT=str(ws))
    res = CliAgentHandler().handle_task(
        {"title": "where", "description": "", "cwd": str(other), "workspace_root": str(other)},
        cfg,
    )
    assert os.path.realpath(str(ws)) in res.text
    assert os.path.realpath(str(other)) not in res.text

    # Invalid operator workspace root raises HandlerError.
    cfg_bad = _make_config(tmp_path, script, FMC_CLI_WORKSPACE_ROOT=str(tmp_path / "nope"))
    with pytest.raises(HandlerError):
        CliAgentHandler().handle_task({"title": "hi"}, cfg_bad)


def test_empty_output_and_factory_config_type(tmp_path):
    script = _make_script(tmp_path, "pass\n")
    cfg = _make_config(tmp_path, script)
    res = CliAgentHandler().handle_task({"title": "quiet"}, cfg)
    assert res.text == "Completed with no text output."

    # Default tool is claude when cli_tool empty.
    cfg_default = load_agent_config(path=None, env={"FMC_HANDLER_TYPE": "cli"}, overrides={"token": "t", "agent_id": "a1"})
    cfg_default.cli_tool = ""
    cfg_default.cli_binary = script
    cfg_default.cli_allow_custom_binary = True
    cfg_default.cli_workspace_root = str(tmp_path)
    res2 = CliAgentHandler().handle_message({"body": "hi"}, cfg_default)
    assert res2.text  # ran fake script fine under default tool claude
