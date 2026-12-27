"""Service helpers for the sandboxed Issue -> Worktree -> Draft PR -> CI loop (W34).

Security invariants enforced here:
- Feature flag and push flag read dynamically from server env per call.
- Git subprocesses run argv lists with ``shell=False``, ``GIT_TERMINAL_PROMPT=0``
  and minimal clean environments (never app secrets).
- Repo names resolve inside realpath ``FMC_GIT_WORKSPACE_ROOT`` only; worktrees
  live strictly under ``<workspace_root>/.mc-worktrees``.
- GitHub token is read from server env only and never placed in argv, audit
  metadata or API payloads. Push auth uses ``GIT_CONFIG_KEY_0`` / ``GIT_CONFIG_VALUE_0``
  env configuration so ``ps`` never sees credentials.
"""

from __future__ import annotations

import os
import re
import shutil
import signal
import subprocess
from typing import Any, Dict, List, Optional, Tuple

import httpx

from .models_git_workflows import GitWorkItem
from .schemas_git_workflows import MC_BRANCH_RE, valid_owner_repo, valid_repo_name

GITHUB_API_BASE = "https://api.github.com"
GITHUB_WEB_BASE = "https://github.com"

SAFE_GIT_ENV_KEYS = ("PATH", "HOME", "USER")
SAFE_CLI_ENV_KEYS = (
    "PATH",
    "HOME",
    "USER",
    "LANG",
    "TMPDIR",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
)
CLI_TOOLS = ("claude", "codex", "hermes")

_SECRET_REGEXES = (
    re.compile(r"sk-[A-Za-z0-9_\-]{8,}"),
    re.compile(r"fmc_[A-Za-z0-9_\-]{8,}"),
    re.compile(r"ghp_[A-Za-z0-9]{8,}"),
    re.compile(r"github_pat_[A-Za-z0-9_]{8,}"),
    re.compile(r"gho_[A-Za-z0-9]{8,}"),
    re.compile(r"Bearer\s+[A-Za-z0-9._\-]{12,}"),
)
_EXTERNAL_REF_RE = re.compile(r"\[external-ref:([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#\d+)\]")
_TRUE_VALUES = ("1", "true", "yes", "on")


def git_workflow_enabled() -> bool:
    """Dynamic opt-in switch — never cached at import time."""
    return os.environ.get("FMC_GIT_WORKFLOW_ENABLED", "").strip().lower() in _TRUE_VALUES


def git_push_flag_enabled() -> bool:
    return os.environ.get("FMC_GIT_PUSH_ENABLED", "").strip().lower() in _TRUE_VALUES


def _server_token() -> Optional[str]:
    token = (os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or "").strip()
    return token or None


def push_enabled() -> bool:
    return git_push_flag_enabled() and bool(_server_token())


def workspace_root_path() -> Optional[str]:
    raw = (os.environ.get("FMC_GIT_WORKSPACE_ROOT") or "").strip()
    if not raw or not os.path.isdir(raw):
        return None
    return os.path.realpath(raw)


def allowed_repo_names(limit: int = 100) -> List[str]:
    ws = workspace_root_path()
    if ws is None:
        return []
    names: List[str] = []
    try:
        entries = sorted(os.listdir(ws))
    except OSError:
        return []
    for name in entries:
        if len(names) >= limit:
            break
        if not valid_repo_name(name):
            continue
        candidate = os.path.realpath(os.path.join(ws, name))
        if not candidate.startswith(ws + os.sep):
            continue
        if os.path.isdir(candidate) and os.path.isdir(os.path.join(candidate, ".git")):
            names.append(name)
    return names


def sanitize_text(text: Any, extra_tokens: Optional[List[Optional[str]]] = None) -> str:
    out = str(text or "")
    for token in list(extra_tokens or []) + [
        _server_token(),
        os.environ.get("FMC_MODEL_API_KEY"),
    ]:
        if token and len(token) >= 4:
            out = out.replace(token, "[REDACTED]")
    for pattern in _SECRET_REGEXES:
        out = pattern.sub("[REDACTED]", out)
    return out


def redact_secrets(text: Any) -> str:
    return sanitize_text(text)


def _run_git(
    args: list[str],
    cwd: str,
    timeout: int = 30,
    extra_env: dict | None = None,
) -> subprocess.CompletedProcess:
    """Run ``git`` with argv (never a shell), clean env and hard timeout.

    Returns CompletedProcess without raising on non-zero exit so callers can
    decide status codes. Secrets may be passed ONLY via ``extra_env``.
    """
    env: Dict[str, str] = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "LANG": "C.UTF-8",
        "GIT_TERMINAL_PROMPT": "0",
    }
    for key in ("HOME", "USER"):
        if os.environ.get(key):
            env[key] = os.environ[key]  # type: ignore[index]
    if extra_env:
        for key, value in extra_env.items():
            if value is not None:
                env[str(key)] = str(value)
    return subprocess.run(
        ["git", *[str(a) for a in args]],
        cwd=cwd,
        shell=False,
        capture_output=True,
        text=True,
        timeout=timeout,
        env=env,
    )


def _github_api(method: str, path: str, *, json_body: dict | None = None) -> dict | list:
    """GitHub REST seam with fixed base URL, no redirects and server-env token only."""
    token = _server_token()
    headers = {"Accept": "application/vnd.github+json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    url = GITHUB_API_BASE + (path if path.startswith("/") else f"/{path}")
    try:
        response = httpx.request(
            method,
            url,
            json=json_body,
            headers=headers,
            timeout=15.0,
            follow_redirects=False,
        )
    except httpx.HTTPError as exc:
        from fastapi import HTTPException

        raise HTTPException(
            status_code=502,
            detail=f"GitHub API request failed: {sanitize_text(str(exc), [token])[:200]}",
        ) from exc
    if response.status_code >= 400:
        from fastapi import HTTPException

        raise HTTPException(
            status_code=502,
            detail=f"GitHub API returned HTTP {response.status_code}",
        )
    try:
        data = response.json()
    except ValueError:
        return {}
    return data if isinstance(data, (dict, list)) else {}


def resolve_repo_path(workspace_root: str, repo_name: str) -> str:
    """Resolve ``repo_name`` under workspace root with strict realpath containment."""
    if not valid_repo_name(repo_name):
        raise ValueError("Invalid repository name")
    ws_real = os.path.realpath(workspace_root)
    candidate = os.path.realpath(os.path.join(ws_real, repo_name))
    if not candidate.startswith(ws_real + os.sep):
        raise ValueError("Repository is not an initialized git repo under FMC_GIT_WORKSPACE_ROOT")
    if not os.path.isdir(candidate) or not os.path.isdir(os.path.join(candidate, ".git")):
        raise ValueError("Repository is not an initialized git repo under FMC_GIT_WORKSPACE_ROOT")
    return candidate


def worktrees_root_for(workspace_root: str) -> str:
    return os.path.realpath(os.path.join(os.path.realpath(workspace_root), ".mc-worktrees"))


def worktree_path_for(workspace_root: str, task_id: str) -> str:
    wt_root = worktrees_root_for(workspace_root)
    safe_id = task_id[:12]
    if not re.fullmatch(r"[A-Za-z0-9-]{4,12}", safe_id) or ".." in safe_id:
        raise ValueError("Unsafe task id for worktree path")
    candidate = os.path.join(wt_root, safe_id)
    real_candidate = os.path.realpath(candidate)
    if not real_candidate.startswith(wt_root + os.sep):
        raise ValueError("Worktree path escapes .mc-worktrees directory")
    return candidate


def contained_worktree_realpath(wt_path: str) -> Optional[str]:
    """Return realpath iff it sits directly inside a ``.mc-worktrees`` directory."""
    if not wt_path:
        return None
    real = os.path.realpath(wt_path)
    parent = os.path.dirname(real)
    if os.path.basename(parent) != ".mc-worktrees":
        return None
    if not real.startswith(parent + os.sep) or os.path.basename(real) in ("", ".", ".."):
        return None
    return real


def validate_mc_branch(branch: str) -> bool:
    return bool(branch and MC_BRANCH_RE.match(branch) and not branch.startswith("-") and ".." not in branch)


def extract_external_ref(description: Optional[str]) -> Optional[str]:
    match = _EXTERNAL_REF_RE.search(description or "")
    return match.group(1) if match else None


def serialize_item(item: GitWorkItem, task_title: Optional[str] = None) -> Dict[str, Any]:
    return {
        "id": item.id,
        "task_id": item.task_id,
        "task_title": task_title if task_title is not None else item.task_id,
        "project_id": item.project_id,
        "repo_name": item.repo_name,
        "branch_name": item.branch_name,
        "base_branch": item.base_branch,
        "head_sha": item.head_sha,
        "external_ref": item.external_ref,
        "owner_repo": item.owner_repo,
        "pr_url": item.pr_url,
        "pr_number": item.pr_number,
        "ci_status": item.ci_status,
        "status": item.status,
        "last_output": item.last_output or "",
        "error": item.error,
        "created_at": item.created_at.isoformat() if item.created_at else None,
        "updated_at": item.updated_at.isoformat() if item.updated_at else None,
    }


def build_prompt(title: str, description: Optional[str], branch: str) -> str:
    return (
        f"{title}\n\n{description or ''}\n\n"
        f"You are working inside an isolated git worktree on branch {branch}. "
        "Implement the requested change cleanly in the working tree files. "
        "Run relevant tests if available. "
        'Commit your work on the current branch using git commit -m "<concise message>" '
        "— NEVER push, NEVER merge into main, NEVER modify files outside this worktree."
    )


def build_cli_argv(tool: str, prompt: str) -> List[str]:
    if tool == "claude":
        return ["claude", "-p", prompt]
    if tool == "codex":
        return ["codex", "exec", "--skip-git-repo-check", prompt]
    if tool == "hermes":
        return ["hermes", "-z", prompt]
    raise ValueError(f"Unsupported CLI tool: {tool}")


def cli_child_env() -> Dict[str, str]:
    env = {key: os.environ[key] for key in SAFE_CLI_ENV_KEYS if os.environ.get(key)}
    env["NO_COLOR"] = "1"
    return env


def _kill_process_group(proc: subprocess.Popen) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def run_cli(
    tool: str,
    prompt: str,
    cwd: str,
    timeout_seconds: int,
) -> Tuple[int, str, bool]:
    """Run a CLI coding agent in its own session; killpg on timeout.

    Returns ``(exit_code, combined_output, timed_out)``. Child environment is
    strictly allowlisted — never ``FMC_*``, ``GITHUB_TOKEN``, ``GH_TOKEN``.
    """
    argv = build_cli_argv(tool, prompt)
    child_env = cli_child_env()
    if not shutil.which(tool, path=child_env.get("PATH")):
        return 127, f"{tool} CLI binary not found on PATH", False
    proc = subprocess.Popen(
        argv,
        cwd=cwd,
        env=child_env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        shell=False,
        start_new_session=True,
    )
    timed_out = False
    try:
        out, _ = proc.communicate(timeout=max(1, int(timeout_seconds)))
    except subprocess.TimeoutExpired:
        timed_out = True
        _kill_process_group(proc)
        try:
            out, _ = proc.communicate(timeout=5)
        except subprocess.TimeoutExpired:  # pragma: no cover - defensive
            proc.kill()
            out, _ = proc.communicate()
    return int(proc.returncode if proc.returncode is not None else -1), out or "", timed_out
