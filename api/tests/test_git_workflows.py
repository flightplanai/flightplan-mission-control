"""Tests for W34 sandboxed Issue -> Worktree -> Draft PR -> CI loop.

Uses real git repositories in pytest tmp_path and fake claude/codex/hermes
executables on a fake PATH directory. GitHub HTTP is monkeypatched via the
``_github_api`` seam — zero network calls.
"""

from __future__ import annotations

import json
import os
import stat
import subprocess
import time
from typing import Any, Dict, List

import pytest
from sqlalchemy import select

from app import models
from app.database import SessionLocal
from app.routers import git_workflows as router_mod
from app import services_git_workflows as svc
from app.models_git_workflows import GitWorkItem

from tests.helpers import (
    auth,
    create_agent,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)

BASE = "/api/mc/git-workflow"
TOKEN_VALUE = "ghp_test_token_super_secret_1234567890"
FMC_AGENT_TOKEN_VALUE = "fmc_agent_secret_value_abcdef123456"


def _git(args: List[str], cwd: str) -> subprocess.CompletedProcess:
    env = dict(os.environ)
    env["GIT_TERMINAL_PROMPT"] = "0"
    proc = subprocess.run(
        ["git", *args], cwd=cwd, env=env, capture_output=True, text=True, check=False
    )
    assert proc.returncode == 0, f"git {args} failed: {proc.stderr}"
    return proc


def _init_repo(root: str, name: str = "demo") -> str:
    repo = os.path.join(root, name)
    os.makedirs(repo, exist_ok=True)
    _git(["init", "-b", "main"], cwd=repo)
    with open(os.path.join(repo, "README.md"), "w", encoding="utf-8") as fh:
        fh.write("# demo repo\n")
    _git(["add", "."], cwd=repo)
    _git(
        ["-c", "user.name=T", "-c", "user.email=t@t", "commit", "-m", "init"],
        cwd=repo,
    )
    return repo


@pytest.fixture()
def admin_ctx(client):
    setup = setup_admin(client)
    token = setup["token"]
    project = create_project(client, token, name="Git Project")
    return {"token": token, "project": project}


@pytest.fixture()
def workspace(tmp_path, monkeypatch):
    ws = tmp_path / "ws"
    ws.mkdir()
    repo = _init_repo(str(ws), "demo")
    monkeypatch.setenv("FMC_GIT_WORKFLOW_ENABLED", "true")
    monkeypatch.setenv("FMC_GIT_WORKSPACE_ROOT", str(ws))
    monkeypatch.delenv("FMC_GIT_PUSH_ENABLED", raising=False)
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("GH_TOKEN", raising=False)
    return {"root": str(ws), "repo": repo, "tmp": str(tmp_path)}


def _make_fake_cli(bin_dir: str, name: str, body: str) -> str:
    os.makedirs(bin_dir, exist_ok=True)
    path = os.path.join(bin_dir, name)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(body)
    os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return path


def _prepare(client, auth_token: str, task_id: str, repo_name: str = "demo", **extra):
    return client.post(
        f"{BASE}/prepare",
        json={"task_id": task_id, "repo_name": repo_name, **extra},
        headers=auth(auth_token),
    )


def _audit_blob() -> str:
    db = SessionLocal()
    try:
        rows = db.scalars(select(models.AuditEvent)).all()
        return json.dumps(
            [{"action": r.action, "summary": r.summary, "metadata": r.event_metadata} for r in rows],
            sort_keys=True,
        )
    finally:
        db.close()


def test_disabled_by_default_returns_403_except_status(client, admin_ctx, monkeypatch, tmp_path):
    monkeypatch.delenv("FMC_GIT_WORKFLOW_ENABLED", raising=False)
    monkeypatch.delenv("FMC_GIT_WORKSPACE_ROOT", raising=False)
    monkeypatch.delenv("FMC_GIT_PUSH_ENABLED", raising=False)

    st = client.get(f"{BASE}/status", headers=auth(admin_ctx["token"]))
    assert st.status_code == 200
    body = st.json()
    assert body["enabled"] is False
    assert body["push_enabled"] is False
    assert body["allowed_repo_names"] == []
    assert "workspace_root" not in body

    # Agent tokens: status 200, list and mutations 403.
    agent = create_agent(client, admin_ctx["token"], "Bot", role="worker", project_ids=[admin_ctx["project"]["id"]])
    agent_token = issue_token(client, admin_ctx["token"], agent["id"], {"scopes": ["tasks:read"]})["token"]
    assert client.get(f"{BASE}/status", headers=auth(agent_token)).status_code == 200
    assert client.get(BASE, headers=auth(agent_token)).status_code == 403

    urls = [
        f"{BASE}/prepare",
        f"{BASE}/some-id/execute",
        f"{BASE}/some-id/open-pr",
        f"{BASE}/some-id/refresh-ci",
    ]
    for url in urls:
        for tok in (admin_ctx["token"], agent_token):
            res = client.post(url, json={}, headers=auth(tok))
            assert res.status_code == 403, (url, res.text)
            assert "disabled" in res.json()["detail"]
    assert client.get(BASE, headers=auth(admin_ctx["token"])).status_code == 403
    assert client.delete(f"{BASE}/nope", headers=auth(admin_ctx["token"])).status_code == 403

    for falsy in ("0", "false", "off", "no", ""):
        monkeypatch.setenv("FMC_GIT_WORKFLOW_ENABLED", falsy)
        assert router_mod.git_workflow_enabled() is False
    for truthy in ("1", "true", "TRUE", "yes", " On "):
        monkeypatch.setenv("FMC_GIT_WORKFLOW_ENABLED", truthy)
        assert router_mod.git_workflow_enabled() is True


def test_agents_forbidden_even_when_enabled(client, admin_ctx, workspace):
    agent = create_agent(client, admin_ctx["token"], "Bot2", role="worker", project_ids=[admin_ctx["project"]["id"]])
    agent_token = issue_token(client, admin_ctx["token"], agent["id"], {"scopes": ["tasks:read", "tasks:write"]})["token"]
    task = create_task(client, admin_ctx["token"], admin_ctx["project"]["id"], title="Agent blocked task")
    assert client.get(f"{BASE}/status", headers=auth(agent_token)).status_code == 200
    assert client.get(BASE, headers=auth(agent_token)).status_code == 403
    res = _prepare(client, agent_token, task["id"])
    assert res.status_code == 403
    assert client.delete(f"{BASE}/x", headers=auth(agent_token)).status_code == 403


def test_schema_forbid_extra_and_traversal(client, admin_ctx, workspace):
    token = admin_ctx["token"]
    task = create_task(client, token, admin_ctx["project"]["id"], title="Schema checks")
    for bad_extra in ({"token": "x"}, {"github_token": "x"}, {"base_url": "https://evil.example"}):
        res = _prepare(client, token, task["id"], **bad_extra)
        assert res.status_code == 422, (bad_extra, res.text)

    for bad_repo in ("../escape", "a/b", "a\\b", ".hidden", "-lead", "..", "repo..name", "x" * 90):
        res = _prepare(client, token, task["id"], repo_name=bad_repo)
        assert res.status_code in (400, 422), (bad_repo, res.status_code)

    for bad_branch in ("-evil", "main..x", "../main"):
        res = _prepare(client, token, task["id"], base_branch=bad_branch)
        assert res.status_code == 422, (bad_branch, res.text)

    for bad_owner in ("acme/..", "../widget", "acme/wid..get", "noslash"):
        res = _prepare(client, token, task["id"], owner_repo=bad_owner)
        assert res.status_code == 422, (bad_owner, res.text)

    res = client.post(
        f"{BASE}/anything/execute",
        json={"tool": "bash"},
        headers=auth(token),
    )
    assert res.status_code == 422
    res = client.post(
        f"{BASE}/anything/execute",
        json={"tool": "claude", "timeout_seconds": 0},
        headers=auth(token),
    )
    assert res.status_code == 422


def test_symlink_escape_and_non_git_rejected(client, admin_ctx, workspace, tmp_path):
    outside = tmp_path / "outside_repo"
    outside.mkdir()
    _init_repo(str(tmp_path), "external-git")
    ext_repo = tmp_path / "external-git"
    link = os.path.join(workspace["root"], "linked-out")
    os.symlink(str(ext_repo), link)

    task = create_task(client, admin_ctx["token"], admin_ctx["project"]["id"], title="Symlink test")
    res = _prepare(client, admin_ctx["token"], task["id"], repo_name="linked-out")
    assert res.status_code == 400, res.text
    assert "not an initialized git repo" in res.json()["detail"]

    # Non-git directory inside workspace root also rejected.
    os.makedirs(os.path.join(workspace["root"], "plaindir"))
    res2 = _prepare(client, admin_ctx["token"], task["id"], repo_name="plaindir")
    assert res2.status_code == 400

    # Status only lists real git repos directly inside root, never paths.
    st = client.get(f"{BASE}/status", headers=auth(admin_ctx["token"])).json()
    assert "demo" in st["allowed_repo_names"]
    assert "plaindir" not in st["allowed_repo_names"]
    assert "linked-out" not in st["allowed_repo_names"]
    assert workspace["root"] not in json.dumps(st)


def test_workspace_unset_503_and_missing_task_404_and_base_branch(client, admin_ctx, workspace, monkeypatch):
    task = create_task(client, admin_ctx["token"], admin_ctx["project"]["id"], title="Env checks")
    monkeypatch.delenv("FMC_GIT_WORKSPACE_ROOT")
    res = _prepare(client, admin_ctx["token"], task["id"])
    assert res.status_code == 503
    assert "FMC_GIT_WORKSPACE_ROOT" in res.json()["detail"]

    monkeypatch.setenv("FMC_GIT_WORKSPACE_ROOT", workspace["root"])
    assert _prepare(client, admin_ctx["token"], "nonexistent-task-id").status_code == 404
    res_base = _prepare(client, admin_ctx["token"], task["id"], base_branch="does-not-exist")
    assert res_base.status_code == 400
    assert "base branch not found" in res_base.json()["detail"]


def test_prepare_idempotent_and_worktree_isolation(client, admin_ctx, workspace):
    token = admin_ctx["token"]
    repo = workspace["repo"]
    main_sha_before = _git(["rev-parse", "main"], cwd=repo).stdout.strip()
    task = create_task(client, token, admin_ctx["project"]["id"], title="Prepare once")

    r1 = _prepare(client, token, task["id"], owner_repo="acme/widget")
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    assert d1["created"] is True
    assert d1["branch_name"] == f"mc/task-{task['id'][:12]}"
    assert d1["base_branch"] == "main"
    assert d1["status"] == "prepared"
    assert d1["owner_repo"] == "acme/widget"
    assert "worktree_path" not in d1
    assert "worktree_path" not in r1.text

    r2 = _prepare(client, token, task["id"], base_branch="main")
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["created"] is False
    assert d2["branch_name"] == d1["branch_name"]
    assert d2["head_sha"] == d1["head_sha"]
    assert d2["owner_repo"] == "acme/widget"

    lst = client.get(BASE, headers=auth(token))
    assert lst.status_code == 200
    assert lst.json()["total"] == 1
    assert lst.json()["items"][0]["task_title"] == "Prepare once"
    assert "worktree_path" not in lst.text

    wt_dirs = os.listdir(os.path.join(workspace["root"], ".mc-worktrees"))
    assert wt_dirs == [task["id"][:12]]
    assert _git(["rev-parse", "main"], cwd=repo).stdout.strip() == main_sha_before


def test_execute_real_git_isolation_env_allowlist_and_redaction(client, admin_ctx, workspace, monkeypatch):
    token = admin_ctx["token"]
    repo = workspace["repo"]
    main_sha_before = _git(["rev-parse", "main"], cwd=repo).stdout.strip()
    fake_bin = os.path.join(workspace["tmp"], "fake-bin")
    script = (
        "#!/bin/sh\n"
        'echo "tool=$0 first=$1 second=$2" > cli_marker.txt\n'
        'echo "all_args=$@" >> cli_marker.txt\n'
        'echo "hello from fake cli"\n'
        'echo "running with token $FMC_AGENT_TOKEN"\n'
        'echo "leaked key sk-ABCDEFGHIJKLMNOP1234567890"\n'
    )
    for name in ("claude", "codex", "hermes"):
        _make_fake_cli(fake_bin, name, script)
    monkeypatch.setenv("PATH", f"{fake_bin}:{os.environ['PATH']}")
    monkeypatch.setenv("FMC_AGENT_TOKEN", FMC_AGENT_TOKEN_VALUE)
    monkeypatch.setenv("FMC_MODEL_API_KEY", "model-key-999888777666")

    for tool, expected_frag in (
        ("claude", "-p"),
        ("codex", "--skip-git-repo-check"),
        ("hermes", "-z"),
    ):
        task = create_task(
            client, token, admin_ctx["project"]["id"],
            title=f"Implement {tool} feature", description="Add a marker file",
        )
        prep = _prepare(client, token, task["id"])
        assert prep.status_code == 200, prep.text
        item = prep.json()

        wt_path = os.path.join(workspace["root"], ".mc-worktrees", task["id"][:12])
        assert os.path.isdir(wt_path)
        assert os.path.realpath(wt_path).startswith(os.path.realpath(workspace["root"]) + os.sep)

        ex = client.post(
            f"{BASE}/{item['id']}/execute",
            json={"tool": tool, "timeout_seconds": 30},
            headers=auth(token),
        )
        assert ex.status_code == 200, ex.text
        data = ex.json()
        assert data["status"] == "review", data
        assert data["error"] is None
        assert "worktree_path" not in data
        assert os.path.isfile(os.path.join(wt_path, "cli_marker.txt"))
        assert not os.path.exists(os.path.join(repo, "cli_marker.txt"))
        assert _git(["rev-parse", "main"], cwd=repo).stdout.strip() == main_sha_before
        assert _git(["rev-parse", item["branch_name"]], cwd=repo).stdout.strip() == data["head_sha"]
        assert data["head_sha"] != item["head_sha"]

        with open(os.path.join(wt_path, "cli_marker.txt"), encoding="utf-8") as fh:
            marker_text = fh.read()
        assert expected_frag in marker_text
        # Prompt mentions branch name and safety instructions
        assert item["branch_name"] in marker_text

        assert "running with token \n" in data["last_output"] or "running with token \r" in data["last_output"] or "running with token " in data["last_output"]
        assert FMC_AGENT_TOKEN_VALUE not in data["last_output"]
        assert "sk-ABCDEFGHIJKLMNOP" not in data["last_output"]
        assert "[REDACTED]" in data["last_output"]

        # Task moved to human review with diff summary result.
        t_res = client.get(f"/api/mc/tasks/{task['id']}", headers=auth(token))
        assert t_res.status_code == 200, t_res.text
        task_after = t_res.json()
        assert task_after["status"] == "review"
        assert "git diff --stat" in task_after["result"]
        assert "cli_marker.txt" in task_after["result"]

        # Model API key value never in output or task result
        assert "model-key-999888777666" not in json.dumps(data)
        assert "model-key-999888777666" not in task_after["result"]

        # Delete cleans worktree from disk and DB, never touches task
        dele = client.delete(f"{BASE}/{item['id']}", headers=auth(token))
        assert dele.status_code == 200
        assert dele.json() == {"deleted": True, "id": item["id"]}
        assert not os.path.exists(wt_path)
        assert client.get(BASE, headers=auth(token)).json()["total"] == 0
        assert client.get(f"/api/mc/tasks/{task['id']}", headers=auth(token)).status_code == 200


def test_execute_timeout_kills_process_group_promptly(client, admin_ctx, workspace, monkeypatch):
    fake_bin = os.path.join(workspace["tmp"], "fake-bin-slow")
    _make_fake_cli(fake_bin, "hermes", "#!/bin/sh\nsleep 30\n")
    monkeypatch.setenv("PATH", f"{fake_bin}:{os.environ['PATH']}")

    task = create_task(client, admin_ctx["token"], admin_ctx["project"]["id"], title="Slow task")
    item = _prepare(client, admin_ctx["token"], task["id"]).json()
    started = time.monotonic()
    res = client.post(
        f"{BASE}/{item['id']}/execute",
        json={"tool": "hermes", "timeout_seconds": 1},
        headers=auth(admin_ctx["token"]),
    )
    elapsed = time.monotonic() - started
    assert res.status_code == 200, res.text
    assert elapsed < 8.0, f"Timeout took too long: {elapsed:.2f}s"
    data = res.json()
    assert data["status"] == "error"
    assert "timed out" in (data["error"] or "")
    db = SessionLocal()
    try:
        assert db.get(models.Task, task["id"]).status == "review"
    finally:
        db.close()


def test_open_pr_requires_push_and_token_and_uses_safe_push_env(client, admin_ctx, workspace, monkeypatch):
    token = admin_ctx["token"]
    repo = workspace["repo"]
    task = create_task(client, token, admin_ctx["project"]["id"], title="Ship widget")
    prep = _prepare(client, token, task["id"], owner_repo="acme/widget")
    item_id = prep.json()["id"]

    # Push disabled even with token -> 403
    monkeypatch.setenv("GITHUB_TOKEN", TOKEN_VALUE)
    prep_id = _prepare(client, token, task["id"]).json()["id"]
    res_no_push = client.post(f"{BASE}/{prep_id}/open-pr", headers=auth(token))
    assert res_no_push.status_code == 403
    assert "FMC_GIT_PUSH_ENABLED" in res_no_push.json()["detail"]

    monkeypatch.setenv("FMC_GIT_PUSH_ENABLED", "true")
    # Push enabled, token missing -> 403
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("GH_TOKEN", raising=False)
    res_no_tok = client.post(f"{BASE}/{prep_id}/open-pr", headers=auth(token))
    assert res_no_tok.status_code == 403
    assert "GITHUB_TOKEN" in res_no_tok.json()["detail"] or "GH_TOKEN" in res_no_tok.json()["detail"]

    monkeypatch.setenv("GITHUB_TOKEN", TOKEN_VALUE)
    # Not executed yet -> 400
    assert client.post(f"{BASE}/{prep_id}/open-pr", headers=auth(token)).status_code == 400

    # Execute with fake claude
    fake_bin = os.path.join(workspace["tmp"], "fake-bin-pr")
    _make_fake_cli(fake_bin, "claude", "#!/bin/sh\necho change > feature.txt\n")
    monkeypatch.setenv("PATH", f"{fake_bin}:{os.environ['PATH']}")
    ex = client.post(f"{BASE}/{item_id}/execute", json={"tool": "claude"}, headers=auth(token))
    assert ex.json()["status"] == "review"

    # Item without owner_repo -> 403 on open-pr even when ready
    task2 = create_task(client, token, admin_ctx["project"]["id"], title="No owner repo")
    item2 = _prepare(client, token, task2["id"]).json()
    ex2 = client.post(f"{BASE}/{item2['id']}/execute", json={"tool": "claude"}, headers=auth(token))
    assert ex2.json()["status"] == "review"
    res_no_owner = client.post(f"{BASE}/{item2['id']}/open-pr", headers=auth(token))
    assert res_no_owner.status_code == 403

    # SSH remote origin must be rejected (400) and never pushed
    _git(["remote", "add", "origin", "git@github.com:acme/widget.git"], cwd=repo)
    res_ssh = client.post(f"{BASE}/{item_id}/open-pr", headers=auth(token))
    assert res_ssh.status_code == 400
    assert "https://github.com" in res_ssh.json()["detail"]
    _git(["remote", "set-url", "origin", "https://github.com/acme/widget.git"], cwd=repo)

    orig_run_git = svc._run_git
    push_calls = []
    gh_calls = []

    def wrapped_run_git(args, cwd, timeout=30, extra_env=None):
        if args and args[0] == "push":
            assert TOKEN_VALUE not in " ".join(args)
            assert extra_env is not None
            assert extra_env.get("GIT_CONFIG_KEY_0") == "http.https://github.com/.extraheader"
            assert TOKEN_VALUE in extra_env.get("GIT_CONFIG_VALUE_0", "")
            push_calls.append(list(args))
            return subprocess.CompletedProcess(args, 0, stdout="pushed", stderr="")
        return orig_run_git(args, cwd, timeout=timeout, extra_env=extra_env)

    def fake_gh(method, path, *, json_body=None):
        gh_calls.append((method, path, json_body))
        return {"number": 7, "html_url": "https://github.com/acme/widget/pull/7"}

    monkeypatch.setattr(router_mod, "_run_git", wrapped_run_git)
    monkeypatch.setattr(router_mod, "_github_api", fake_gh)

    pr = client.post(f"{BASE}/{item_id}/open-pr", headers=auth(token))
    assert pr.status_code == 200, pr.text
    pdata = pr.json()
    assert pdata["status"] == "pr_open"
    assert pdata["pr_number"] == 7
    assert pdata["pr_url"] == "https://github.com/acme/widget/pull/7"
    assert pdata["ci_status"] == "pending"
    assert TOKEN_VALUE not in pr.text

    assert len(push_calls) == 1
    assert len(gh_calls) == 1
    method, path, body = gh_calls[0]
    assert method == "POST"
    assert path == "/repos/acme/widget/pulls"
    assert body["draft"] is True
    assert body["head"] == pdata["branch_name"]
    assert body["base"] == "main"

    # Idempotent second open-pr creates no duplicate PR
    pr_again = client.post(f"{BASE}/{item_id}/open-pr", headers=auth(token))
    assert pr_again.status_code == 200
    assert pr_again.json()["pr_number"] == 7
    assert len(gh_calls) == 1

    audits = _audit_blob()
    assert "git_workflow.pr_opened" in audits
    assert TOKEN_VALUE not in audits
    assert TOKEN_VALUE[-6:] not in audits


def test_open_pr_push_failure_returns_502_without_token(client, admin_ctx, workspace, monkeypatch):
    token = admin_ctx["token"]
    repo = workspace["repo"]
    _git(["remote", "add", "origin", "https://github.com/acme/widget.git"], cwd=repo)
    task = create_task(client, token, admin_ctx["project"]["id"], title="Push fail")
    item = _prepare(client, token, task["id"], owner_repo="acme/widget").json()
    fake_bin = os.path.join(workspace["tmp"], "fake-bin-pf")
    _make_fake_cli(fake_bin, "claude", "#!/bin/sh\necho hi > a.txt\n")
    monkeypatch.setenv("PATH", f"{fake_bin}:{os.environ['PATH']}")
    client.post(f"{BASE}/{item['id']}/execute", json={"tool": "claude"}, headers=auth(token))

    monkeypatch.setenv("FMC_GIT_PUSH_ENABLED", "true")
    monkeypatch.setenv("GITHUB_TOKEN", TOKEN_VALUE)
    orig = svc._run_git

    def fail_push(args, cwd, timeout=30, extra_env=None):
        if args and args[0] == "push":
            return subprocess.CompletedProcess(args, 128, stdout="", stderr=f"fatal: auth failed for {TOKEN_VALUE}")
        return orig(args, cwd, timeout=timeout, extra_env=extra_env)

    monkeypatch.setattr(router_mod, "_run_git", fail_push)
    res = client.post(f"{BASE}/{item['id']}/open-pr", headers=auth(token))
    assert res.status_code == 502
    assert TOKEN_VALUE not in res.text
    assert "[REDACTED]" in res.json()["detail"]


def test_refresh_ci_states_and_human_review_gate_preserved(client, admin_ctx, workspace, monkeypatch):
    token = admin_ctx["token"]
    task = create_task(client, token, admin_ctx["project"]["id"], title="CI tracking")
    item = _prepare(client, token, task["id"], owner_repo="acme/widget").json()

    # Missing owner_repo on another item -> 400
    task_no_repo = create_task(client, token, admin_ctx["project"]["id"], title="No owner CI")
    item_no_repo = _prepare(client, token, task_no_repo["id"]).json()
    assert client.post(f"{BASE}/{item_no_repo['id']}/refresh-ci", headers=auth(token)).status_code == 400

    fake_bin = os.path.join(workspace["tmp"], "fake-bin-ci")
    _make_fake_cli(fake_bin, "claude", "#!/bin/sh\necho ci > ci.txt\n")
    monkeypatch.setenv("PATH", f"{fake_bin}:{os.environ['PATH']}")
    ex = client.post(f"{BASE}/{item['id']}/execute", json={"tool": "claude"}, headers=auth(token))
    assert ex.json()["status"] == "review"

    state: Dict[str, Any] = {"payload": {}}
    calls = []

    def fake_gh(method, path, *, json_body=None):
        calls.append((method, path))
        return state["payload"]

    # Test service-level monkeypatch seam also works via router fallback resolution.
    monkeypatch.setattr(svc, "_github_api", fake_gh)

    scenarios = [
        ({"total_count": 1, "check_runs": [{"status": "completed", "conclusion": "failure"}]}, "failed", "ci_failed"),
        ({"total_count": 1, "check_runs": [{"status": "in_progress", "conclusion": None}]}, "running", "ci_running"),
        ({"total_count": 0, "check_runs": []}, "pending", "ci_running"),
        (
            {"total_count": 2, "check_runs": [{"status": "completed", "conclusion": "success"}, {"status": "completed", "conclusion": "skipped"}]},
            "passed",
            "ci_passed",
        ),
    ]
    for payload, expected_ci, expected_status in scenarios:
        state["payload"] = payload
        res = client.post(f"{BASE}/{item['id']}/refresh-ci", headers=auth(token))
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["ci_status"] == expected_ci
        assert body["status"] == expected_status
        assert "worktree_path" not in body
        t = client.get(f"/api/mc/tasks/{task['id']}", headers=auth(token)).json()
        assert t["status"] == "review", "CI refresh must never bypass human review gate"
    assert all(m == "GET" for m, _ in calls)
    assert calls[0][1] == f"/repos/acme/widget/commits/{ex.json()['head_sha']}/check-runs"
    assert "git_workflow.ci_checked" in _audit_blob()


def test_github_api_transport_seam_headers_and_fixed_base(client, monkeypatch):
    captured = {}

    class FakeResp:
        status_code = 200

        def json(self):
            return {"ok": True}

    def fake_request(method, url, **kwargs):
        captured.update({"method": method, "url": url, **kwargs})
        return FakeResp()

    monkeypatch.setattr(svc.httpx, "request", fake_request)
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("GH_TOKEN", raising=False)
    out = svc._github_api("GET", "/repos/acme/widget/commits/abc/check-runs")
    assert out == {"ok": True}
    assert captured["url"] == "https://api.github.com/repos/acme/widget/commits/abc/check-runs"
    assert "Authorization" not in captured["headers"]
    assert captured["follow_redirects"] is False

    monkeypatch.setenv("GITHUB_TOKEN", TOKEN_VALUE)
    svc._github_api("POST", "/repos/acme/widget/pulls", json_body={"draft": True})
    assert captured["headers"]["Authorization"] == f"Bearer {TOKEN_VALUE}"


def test_delete_never_removes_paths_outside_mc_worktrees(client, admin_ctx, workspace):
    token = admin_ctx["token"]
    task = create_task(client, token, admin_ctx["project"]["id"], title="Forged path item")
    sentinel_dir = os.path.join(workspace["root"], "sentinel-important")
    os.makedirs(sentinel_dir, exist_ok=True)
    with open(os.path.join(sentinel_dir, "keep.txt"), "w") as fh:
        fh.write("do not delete")

    db = SessionLocal()
    try:
        forged = GitWorkItem(
            task_id=task["id"],
            project_id=task["project_id"],
            repo_name="demo",
            branch_name="mc/not-safe",
            base_branch="main",
            worktree_path=sentinel_dir,
            status="prepared",
        )
        db.add(forged)
        db.commit()
        fid = forged.id
    finally:
        db.close()

    res = client.delete(f"{BASE}/{fid}", headers=auth(token))
    assert res.status_code == 200
    assert os.path.isfile(os.path.join(sentinel_dir, "keep.txt"))
