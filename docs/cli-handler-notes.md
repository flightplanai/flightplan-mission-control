# Local CLI agent handler (`CliAgentHandler`) — W16 notes

`agent/fmc_agent/cli_handler.py` implements `CliAgentHandler` (`name = "cli"`), invoked by the
pre-wired `build_handler` factory when `handler.type == "cli"`. It runs a locally installed,
already-authenticated coding CLI in headless one-shot mode against a task or chat message.

## Supported tools and argv

`cli_tool` is lowercased/stripped and must be one of `claude`, `codex`, `hermes`. Any other value
(`bash`, `sh`, `python`, etc.) raises `HandlerError` before spawning anything — the handler never
executes arbitrary shells or interpreters.

| `cli_tool` | argv |
|---|---|
| `claude` (default) | `[binary, "-p", prompt]` |
| `codex` | `[binary, "exec", "--skip-git-repo-check", prompt]` |
| `hermes` | `[binary, "-z", prompt]` (Hermes permission gates preserved — no `--yolo`) |

- Task prompt: `title + "\n\n" + description`. Chat message prompt: `message["body"]`.
- The prompt is always a **single list element** in `argv` with `shell=False` — untrusted task or
  message text is never interpolated into a shell command or flag string.
- `start_new_session=True` starts a new POSIX session/process group so timeouts kill the whole
  process tree (including sub-agents/children spawned by the CLI), not just the parent.

## Binary, workspace and timeout configuration

- Binary resolution: `shutil.which(tool)` on `PATH` by default.
  - Setting `cli_binary` together with `cli_allow_custom_binary=True` (env
    `FMC_CLI_BINARY` + `FMC_CLI_ALLOW_CUSTOM_BINARY=true`) pins execution to an explicit binary.
    The path is `realpath`-resolved and verified to exist and have execute permission.
    `cli_tool` still must be `claude`/`codex`/`hermes` even with a custom binary (the tool selects
    the argv flag convention).
- Working directory: `realpath(cli_workspace_root or handler.cwd or os.getcwd())`. Must be an
  existing directory. **Never** derived from task or message fields, so remote task authors cannot
  point the CLI at arbitrary directories on the agent host.
- Timeout: `max(1.0, float(cli_timeout_seconds))` (env `FMC_CLI_TIMEOUT`, default 600s).

## Security invariants

1. **Child environment allowlist only.** Only `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`,
   `TMPDIR`, `TEMP`, `TMP`, `SHELL`, `TERM`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `CLAUDE_CONFIG_DIR`
   and `CODEX_HOME` are copied from `os.environ`. `FMC_AGENT_TOKEN`, `FMC_TOKEN`,
   `FMC_MODEL_API_KEY`, `OPENAI_API_KEY`, `GITHUB_TOKEN` and all other secrets are never inherited.
   CLIs authenticate via their own local profiles under `HOME` (or `CLAUDE_CONFIG_DIR` / `CODEX_HOME`).
2. **Output redaction (`_redact`).** Redacts `fmc_*` tokens, `sk-*` keys, `ghp_*` GitHub tokens and
   `Bearer ...` headers to `[redacted]`. Applied to every line *before* `_progress_cb` is invoked
   (so raw secrets never reach run events via progress streaming), to retained result lines, and to
   non-zero-exit error snippets.
3. **Bounded memory & non-blocking I/O.** Stdout/stderr (merged) are read on a daemon reader thread
   into a `queue.Queue`. The main loop waits with `q.get(timeout=remaining)` against a monotonic
   deadline, so a child that stops writing cannot hang the handler. Lines are stripped, capped at
   500 characters, and retained in a `collections.deque(maxlen=500)`.
4. **Hard timeout.** On deadline expiry: `os.killpg(proc.pid, signal.SIGKILL)` (fallback `proc.kill()`),
   `proc.wait(timeout=5)`, reader join (`timeout=1s`), then `HandlerError("<tool> CLI timed out after Ns")`.
   `finally` cleanup also kills any still-running child on unexpected errors.
5. **Graceful task failure.** All config, spawn (`OSError`), non-zero exit (`rc != 0`) and timeout
   problems raise `HandlerError` (never raw exceptions), so `AgentRuntime` marks the task failed
   and posts a scrubbed error run event without crashing its polling loop.
6. **Telemetry isolation.** Exceptions raised by the runtime's progress callback are swallowed so
   transient Mission Control API failures never abort the local CLI run. Runtime resets the
   callback to `None` via `set_progress_callback(None)` after each task.

## Return shape and tests

- Success returns `HandlerResult(text="\n".join(last_500_lines).strip() or "Completed with no text output.", usage=None)`.
- Tests in `agent/tests/test_cli_handler.py` use temporary executable Python scripts (`tmp_path`,
  `chmod 0o755`) pointed to via `cli_binary` + `cli_allow_custom_binary=True`. They never invoke
  real `claude`, `codex` or `hermes` binaries or call paid cloud APIs.
