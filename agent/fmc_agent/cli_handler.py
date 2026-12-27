"""Local CLI agent handler for Claude Code, Codex and Hermes (no shell)."""
from __future__ import annotations

import collections
import os
import queue
import re
import shutil
import signal
import subprocess
import threading
import time
from typing import Any, Callable, Deque, Dict, List, Optional, Tuple

from .config import AgentConfig
from .handlers import BaseHandler, HandlerError, HandlerResult

_ALLOWED_TOOLS = frozenset({"claude", "codex", "hermes"})

_SAFE_ENV_KEYS = frozenset({
    "PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "TEMP", "TMP",
    "SHELL", "TERM", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME",
})

_SECRET_PATTERNS = [
    re.compile(r"fmc_[A-Za-z0-9_\-]{8,}"),
    re.compile(r"sk-[A-Za-z0-9_\-]{8,}"),
    re.compile(r"ghp_[A-Za-z0-9]{12,}"),
    re.compile(r"Bearer\s+[A-Za-z0-9._\-]{10,}"),
]


def _redact(text: str) -> str:
    """Replace common secret/token patterns with ``[redacted]``."""
    out = str(text or "")
    for pat in _SECRET_PATTERNS:
        out = pat.sub("[redacted]", out)
    return out


class CliAgentHandler(BaseHandler):
    """Run a local headless coding CLI (claude, codex or hermes) per task/message."""

    name = "cli"

    def __init__(self) -> None:
        self._progress_cb: Optional[Callable[[str], None]] = None

    def set_progress_callback(self, cb: Optional[Callable[[str], None]]) -> None:
        self._progress_cb = cb

    def handle_message(self, message: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        tool = (config.cli_tool or "claude").strip().lower()
        prompt = str(message.get("body") or "")
        return self._run_prompt(tool, prompt, config)

    def handle_task(self, task: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        tool = (config.cli_tool or "claude").strip().lower()
        title = str(task.get("title") or "")
        description = str(task.get("description") or "")
        prompt = title + "\n\n" + description
        return self._run_prompt(tool, prompt, config)

    def _resolve_binary(self, config: AgentConfig) -> Tuple[str, str]:
        tool = (config.cli_tool or "claude").strip().lower()
        return tool, self._binary_for_tool(tool, config)

    def _binary_for_tool(self, tool: str, config: AgentConfig) -> str:
        if tool not in _ALLOWED_TOOLS:
            raise HandlerError(f"unsupported cli_tool {tool!r}; allowed: claude, codex, hermes")
        if config.cli_binary and config.cli_allow_custom_binary:
            binary = os.path.realpath(str(config.cli_binary))
            if not os.path.exists(binary) or not os.access(binary, os.X_OK):
                raise HandlerError(f"configured cli_binary is not an executable file: {binary}")
            return binary
        binary = shutil.which(tool)
        if not binary:
            raise HandlerError(f"{tool} CLI binary not found on PATH")
        return binary

    def _workspace_root(self, config: AgentConfig) -> str:
        cwd = getattr(config.handler, "cwd", None) if getattr(config, "handler", None) else None
        root = os.path.realpath(config.cli_workspace_root or cwd or os.getcwd())
        if not os.path.isdir(root):
            raise HandlerError(f"CLI workspace directory does not exist: {root}")
        return root

    def _build_argv(self, tool: str, binary: str, prompt: str) -> List[str]:
        if tool == "claude":
            return [binary, "-p", prompt]
        if tool == "codex":
            return [binary, "exec", "--skip-git-repo-check", prompt]
        if tool == "hermes":
            return [binary, "-z", prompt]
        raise HandlerError(f"unsupported cli_tool {tool!r}; allowed: claude, codex, hermes")

    def _kill_group(self, proc: subprocess.Popen) -> None:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass

    def _run_prompt(self, tool: str, prompt: str, config: AgentConfig) -> HandlerResult:
        tool = (tool or "").strip().lower()
        binary = self._binary_for_tool(tool, config)
        argv = self._build_argv(tool, binary, str(prompt or ""))
        root = self._workspace_root(config)
        child_env = {k: v for k, v in os.environ.items() if k in _SAFE_ENV_KEYS}

        try:
            timeout = max(1.0, float(config.cli_timeout_seconds))
        except (TypeError, ValueError):
            timeout = 600.0

        try:
            proc = subprocess.Popen(
                argv,
                cwd=root,
                env=child_env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
                shell=False,
                start_new_session=True,
            )
        except OSError as exc:
            raise HandlerError(f"failed to start {tool} CLI: {exc}") from exc

        q: "queue.Queue[Optional[str]]" = queue.Queue()

        def _reader() -> None:
            stream = proc.stdout
            try:
                if stream is not None:
                    while True:
                        line = stream.readline()
                        if not line:
                            break
                        q.put(line)
            except (ValueError, OSError):
                pass
            finally:
                try:
                    if stream is not None:
                        stream.close()
                except Exception:
                    pass
                q.put(None)

        reader = threading.Thread(target=_reader, daemon=True)
        reader.start()
        deadline = time.monotonic() + timeout
        lines: Deque[str] = collections.deque(maxlen=500)

        def _emit(raw_line: str) -> None:
            stripped = raw_line.strip()
            if not stripped:
                return
            clean = _redact(stripped)[:500]
            lines.append(clean)
            cb = self._progress_cb
            if cb is not None:
                try:
                    cb(clean)
                except Exception:
                    pass

        def _drain_nowait() -> None:
            while True:
                try:
                    item = q.get_nowait()
                except queue.Empty:
                    return
                if item is None:
                    return
                _emit(item)

        try:
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    if proc.poll() is not None:
                        _drain_nowait()
                        break
                    self._kill_group(proc)
                    try:
                        proc.wait(timeout=5)
                    except Exception:
                        pass
                    reader.join(timeout=1.0)
                    raise HandlerError(f"{tool} CLI timed out after {int(timeout)}s")
                try:
                    item = q.get(timeout=remaining)
                except queue.Empty:
                    if proc.poll() is not None:
                        _drain_nowait()
                        break
                    if time.monotonic() >= deadline:
                        self._kill_group(proc)
                        try:
                            proc.wait(timeout=5)
                        except Exception:
                            pass
                        reader.join(timeout=1.0)
                        raise HandlerError(f"{tool} CLI timed out after {int(timeout)}s")
                    continue
                if item is None:
                    break
                _emit(item)

            try:
                rc = proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self._kill_group(proc)
                try:
                    proc.wait(timeout=5)
                except Exception:
                    pass
                reader.join(timeout=1.0)
                raise HandlerError(f"{tool} CLI timed out after {int(timeout)}s")
            reader.join(timeout=1.0)
        finally:
            if proc.poll() is None:
                self._kill_group(proc)
                try:
                    proc.wait(timeout=5)
                except Exception:
                    pass

        if rc != 0:
            snippet = _redact("\n".join(lines).strip())[-300:]
            raise HandlerError(f"{tool} CLI exited with code {rc}: {snippet}")

        text = _redact("\n".join(lines).strip()) or "Completed with no text output."
        return HandlerResult(text=text, usage=None)
