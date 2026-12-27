"""Sandboxed GitHub Issue -> Worktree -> Draft PR -> CI loop endpoints (W34).

Opt-in via server env ``FMC_GIT_WORKFLOW_ENABLED`` (default OFF, dynamic).
Tokens live only in server env; branches commit locally, PRs are always draft
and merges always require human review on GitHub.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from typing import Any, Callable, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import events, models
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal
from ..models import utcnow
from ..models_git_workflows import GitWorkItem
from ..schemas_git_workflows import (
    GitExecuteRequest,
    GitPrepareRequest,
    valid_owner_repo,
)
from ..services_task_hooks import notify_task_status_changed
from .. import services_git_workflows as svc

router = APIRouter(tags=["git_workflows"])

_DISABLED_DETAIL = "Git workflows are disabled on this server (set FMC_GIT_WORKFLOW_ENABLED=true to opt in)"
_ORIG_RUN_GIT = svc._run_git
_ORIG_GH_API = svc._github_api

# Module-level seams (monkeypatchable on either router or service module).
_run_git = svc._run_git
_github_api = svc._github_api
_kill_process_group = svc._kill_process_group


def _git_runner() -> Callable[..., subprocess.CompletedProcess]:
    if _run_git is not _ORIG_RUN_GIT:
        return _run_git
    return svc._run_git


def _gh_caller() -> Callable[..., dict | list]:
    if _github_api is not _ORIG_GH_API:
        return _github_api
    return svc._github_api


def git_workflow_enabled() -> bool:
    return svc.git_workflow_enabled()


def require_git_workflow_enabled(principal: Principal = Depends(get_principal)) -> Principal:
    # Runs as a FastAPI dependency BEFORE body schema validation so disabled
    # deployments always return 403 (never a validation 422) for non-status routes.
    if not git_workflow_enabled():
        raise HTTPException(status_code=403, detail=_DISABLED_DETAIL)
    return principal


def require_human_git_workflow(
    principal: Principal = Depends(require_git_workflow_enabled),
) -> Principal:
    if principal.kind != "user":
        raise HTTPException(status_code=403, detail="Human user required")
    return principal


def _require_human_enabled(principal: Principal) -> None:
    if not git_workflow_enabled():
        raise HTTPException(status_code=403, detail=_DISABLED_DETAIL)
    if principal.kind != "user":
        raise HTTPException(status_code=403, detail="Human user required")


def _get_item_or_404(db: Session, item_id: str) -> GitWorkItem:
    item = db.get(GitWorkItem, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Git work item not found")
    return item


def _serialize_with_task(db: Session, item: GitWorkItem, created: Optional[bool] = None) -> Dict[str, Any]:
    task = db.get(models.Task, item.task_id)
    data = svc.serialize_item(item, task_title=task.title if task else item.task_id)
    if created is not None:
        data["created"] = created
    return data


@router.get("/api/mc/git-workflow/status")
def git_workflow_status(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    # Both human users and agent tokens may read non-sensitive feature status.
    ws_configured = svc.workspace_root_path() is not None
    token_configured = bool(svc._server_token())
    return {
        "enabled": git_workflow_enabled(),
        "workspace_configured": ws_configured,
        "push_enabled": svc.git_push_flag_enabled() and token_configured,
        "github_token_configured": token_configured,
        "allowed_repo_names": svc.allowed_repo_names(100) if ws_configured else [],
    }


@router.get("/api/mc/git-workflow")
def list_git_workflows(
    principal: Principal = Depends(require_human_git_workflow),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_human_enabled(principal)
    rows = list(
        db.scalars(
            select(GitWorkItem).order_by(GitWorkItem.created_at.desc(), GitWorkItem.id.asc())
        ).all()
    )
    task_ids = {row.task_id for row in rows}
    titles: Dict[str, str] = {}
    if task_ids:
        for t in db.scalars(select(models.Task).where(models.Task.id.in_(task_ids))).all():
            titles[t.id] = t.title
    items = [svc.serialize_item(row, task_title=titles.get(row.task_id, row.task_id)) for row in rows]
    return {"items": items, "total": len(items)}


@router.post("/api/mc/git-workflow/prepare")
def prepare_git_workflow(
    payload: GitPrepareRequest,
    principal: Principal = Depends(require_human_git_workflow),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_human_enabled(principal)
    ws_real = svc.workspace_root_path()
    if ws_real is None:
        raise HTTPException(
            status_code=503,
            detail="FMC_GIT_WORKSPACE_ROOT is not configured on the server",
        )
    task = db.get(models.Task, payload.task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")

    existing = db.scalar(select(GitWorkItem).where(GitWorkItem.task_id == task.id))
    if existing is not None:
        return _serialize_with_task(db, existing, created=False)

    try:
        repo_path = svc.resolve_repo_path(ws_real, payload.repo_name)
        wt_path = svc.worktree_path_for(ws_real, task.id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    branch_name = f"mc/task-{task.id[:12]}"
    if not svc.validate_mc_branch(branch_name):
        raise HTTPException(status_code=400, detail="Invalid task branch name")

    run_git = _git_runner()
    # Verify base branch exists locally or on origin remote-tracking refs.
    base_ref = None
    for candidate_ref in (f"refs/heads/{payload.base_branch}", f"refs/remotes/origin/{payload.base_branch}"):
        check = run_git(["rev-parse", "--verify", candidate_ref], cwd=repo_path)
        if check.returncode == 0:
            base_ref = payload.base_branch
            break
    if base_ref is None:
        raise HTTPException(status_code=400, detail="base branch not found")

    wt_root = svc.worktrees_root_for(ws_real)
    os.makedirs(wt_root, exist_ok=True)
    # Re-verify containment after creating parent directory.
    if svc.contained_worktree_realpath(wt_path) is None:
        raise HTTPException(status_code=400, detail="Worktree path containment check failed")

    try:
        add = run_git(
            ["worktree", "add", wt_path, "-b", branch_name, base_ref],
            cwd=repo_path,
            timeout=60,
        )
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=504, detail="git worktree add timed out") from exc
    if add.returncode != 0:
        raise HTTPException(
            status_code=400,
            detail=f"git worktree add failed: {svc.sanitize_text(add.stderr or add.stdout)[:300]}",
        )

    head = run_git(["rev-parse", "HEAD"], cwd=wt_path)
    head_sha = head.stdout.strip() if head.returncode == 0 else None
    external_ref = payload.external_ref or svc.extract_external_ref(task.description)

    item = GitWorkItem(
        task_id=task.id,
        project_id=task.project_id,
        repo_name=payload.repo_name,
        branch_name=branch_name,
        base_branch=payload.base_branch,
        worktree_path=wt_path,
        head_sha=head_sha or None,
        external_ref=external_ref,
        owner_repo=payload.owner_repo,
        ci_status="not_configured",
        status="prepared",
        last_output="",
        created_by=principal.id,
    )
    db.add(item)
    db.flush()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="git_workflow.prepared",
        target_type="git_work_item",
        target_id=item.id,
        summary=f"Prepared isolated git worktree for task {task.id[:8]} in repo {item.repo_name}",
        metadata={"repo_name": item.repo_name, "branch_name": item.branch_name},
    )
    db.commit()
    db.refresh(item)
    return _serialize_with_task(db, item, created=True)


@router.post("/api/mc/git-workflow/{item_id}/execute")
def execute_git_workflow(
    item_id: str,
    payload: GitExecuteRequest,
    principal: Principal = Depends(require_human_git_workflow),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_human_enabled(principal)
    item = _get_item_or_404(db, item_id)
    task = db.get(models.Task, item.task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")

    wt_real = svc.contained_worktree_realpath(item.worktree_path)
    if wt_real is None or not os.path.isdir(wt_real):
        raise HTTPException(status_code=400, detail="Worktree directory is missing or outside .mc-worktrees")
    ws_real = svc.workspace_root_path()
    if ws_real is not None:
        wt_root = svc.worktrees_root_for(ws_real)
        if os.path.dirname(wt_real) != wt_root:
            raise HTTPException(status_code=400, detail="Worktree is not under the configured workspace .mc-worktrees")

    prompt = svc.build_prompt(task.title, task.description, item.branch_name)
    item.status = "executing"
    item.error = None
    item.updated_at = utcnow()
    db.commit()

    run_git = _git_runner()
    try:
        exit_code, raw_out, timed_out = svc.run_cli(payload.tool, prompt, wt_real, payload.timeout_seconds)
    except OSError as exc:
        exit_code, raw_out, timed_out = 127, f"Failed to start {payload.tool} CLI: {exc.strerror or 'OS error'}", False

    redacted_out = svc.redact_secrets(raw_out)
    item.last_output = redacted_out[-6000:]

    commit_note = ""
    try:
        status_proc = run_git(["status", "--porcelain"], cwd=wt_real)
        if status_proc.returncode == 0 and status_proc.stdout.strip():
            run_git(["add", "-A"], cwd=wt_real)
            commit_proc = run_git(
                [
                    "-c",
                    "user.name=FlightPlan Agent",
                    "-c",
                    "user.email=agent@localhost",
                    "commit",
                    "-m",
                    f"mc task {task.id[:8]}: {task.title[:60]}",
                ],
                cwd=wt_real,
            )
            if commit_proc.returncode == 0:
                commit_note = "Committed working tree changes on task branch."
            else:
                commit_note = f"Auto-commit failed: {svc.sanitize_text(commit_proc.stderr)[:200]}"
        head_proc = run_git(["rev-parse", "HEAD"], cwd=wt_real)
        if head_proc.returncode == 0 and head_proc.stdout.strip():
            item.head_sha = head_proc.stdout.strip()
        diff_proc = run_git(["diff", "--stat", f"{item.base_branch}...HEAD"], cwd=wt_real)
        diff_stat = diff_proc.stdout.strip() if diff_proc.returncode == 0 else ""
        if not diff_stat:
            fallback = run_git(["show", "--stat", "--oneline", "HEAD"], cwd=wt_real)
            diff_stat = fallback.stdout.strip() if fallback.returncode == 0 else "(no diff)"
    except subprocess.TimeoutExpired:
        diff_stat = "(git diff timed out)"
        commit_note = commit_note or "Git status check timed out"

    summary_text = (
        f"{item.branch_name} | exit={exit_code}\n"
        f"{commit_note}\n"
        f"git diff --stat {item.base_branch}...HEAD:\n{diff_stat}\n\n"
        f"{redacted_out[-1500:]}"
    )
    task.result = summary_text
    previous_status = task.status
    task.status = "review"
    task.updated_at = utcnow()
    if task.status != previous_status:
        notify_task_status_changed(db, task)

    if timed_out:
        item.status = "error"
        item.error = f"{payload.tool} timed out after {payload.timeout_seconds}s"[:500]
    elif exit_code == 0:
        item.status = "review"
        item.error = None
    else:
        item.status = "error"
        item.error = f"{payload.tool} exited with code {exit_code}"[:500]
    item.updated_at = utcnow()

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="git_workflow.executed",
        target_type="git_work_item",
        target_id=item.id,
        summary=f"Executed {payload.tool} on task {task.id[:8]} branch ({item.status})",
        metadata={"item_id": item.id, "exit_code": exit_code, "status": item.status},
    )
    db.commit()
    db.refresh(item)
    try:
        events.emit_task_updated(task)
    except Exception:  # pragma: no cover - event delivery must never break API
        pass
    return _serialize_with_task(db, item)


@router.post("/api/mc/git-workflow/{item_id}/open-pr")
def open_pr_git_workflow(
    item_id: str,
    principal: Principal = Depends(require_human_git_workflow),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_human_enabled(principal)
    item = _get_item_or_404(db, item_id)

    token = svc._server_token()
    if not svc.git_push_flag_enabled():
        raise HTTPException(
            status_code=403,
            detail="Git push is disabled (set FMC_GIT_PUSH_ENABLED=true on the server to enable)",
        )
    if not token:
        raise HTTPException(
            status_code=403,
            detail="GitHub token is not configured on the server (set GITHUB_TOKEN or GH_TOKEN)",
        )
    if not item.owner_repo:
        raise HTTPException(
            status_code=403,
            detail="owner_repo is not set on this work item; prepare with owner_repo to open a PR",
        )
    if not valid_owner_repo(item.owner_repo):
        raise HTTPException(status_code=400, detail="Invalid owner_repo on work item")

    allowed_statuses = ("review", "pr_open", "ci_running", "ci_passed", "ci_failed")
    if item.status not in allowed_statuses or not item.head_sha:
        raise HTTPException(
            status_code=400,
            detail="Item must finish CLI execution in review before opening a draft PR",
        )

    # Idempotent: an already-open PR returns the current item without re-creating.
    if item.pr_number:
        return _serialize_with_task(db, item)

    task = db.get(models.Task, item.task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    if not svc.validate_mc_branch(item.branch_name):
        raise HTTPException(status_code=400, detail="Invalid task branch name")

    wt_real = svc.contained_worktree_realpath(item.worktree_path)
    if wt_real is None or not os.path.isdir(wt_real):
        raise HTTPException(status_code=400, detail="Worktree directory is missing")

    run_git = _git_runner()
    remote_proc = run_git(["remote", "get-url", "origin"], cwd=wt_real)
    remote_url = remote_proc.stdout.strip() if remote_proc.returncode == 0 else ""
    if not remote_url.startswith("https://github.com/"):
        raise HTTPException(
            status_code=400,
            detail="origin must be an https://github.com repository to push via GitHub token",
        )

    # Token travels via GIT_CONFIG_* env only — never argv or .git/config on disk.
    extra_env = {
        "GIT_CONFIG_COUNT": "1",
        "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
        "GIT_CONFIG_VALUE_0": f"Authorization: Bearer {token}",
    }
    push_proc = run_git(
        ["push", "origin", f"HEAD:refs/heads/{item.branch_name}"],
        cwd=wt_real,
        timeout=120,
        extra_env=extra_env,
    )
    if push_proc.returncode != 0:
        safe_err = svc.sanitize_text(push_proc.stderr or push_proc.stdout, [token])[:400]
        raise HTTPException(status_code=502, detail=f"git push failed: {safe_err}")

    pr_body = {
        "title": f"[MC] {task.title[:100]}",
        "head": item.branch_name,
        "base": item.base_branch,
        "body": (
            f"Mission Control task {task.id}\n\n"
            "Draft PR — human review required before merge.\n\n"
            f"{(task.result or '')[:1500]}"
        ),
        "draft": True,
    }
    pr_data = _gh_caller()("POST", f"/repos/{item.owner_repo}/pulls", json_body=pr_body)
    if not isinstance(pr_data, dict):
        raise HTTPException(status_code=502, detail="GitHub PR response was not an object")
    pr_number = pr_data.get("number")
    html_url = pr_data.get("html_url")
    if not isinstance(html_url, str) or not html_url.startswith("https://github.com/"):
        html_url = f"https://github.com/{item.owner_repo}/pull/{pr_number}"

    item.pr_number = int(pr_number) if pr_number is not None else None
    item.pr_url = html_url
    item.status = "pr_open"
    item.ci_status = "pending"
    item.error = None
    item.updated_at = utcnow()

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="git_workflow.pr_opened",
        target_type="git_work_item",
        target_id=item.id,
        summary=f"Opened draft PR #{item.pr_number} for {item.owner_repo}",
        metadata={"owner_repo": item.owner_repo, "pr_number": item.pr_number},
    )
    db.commit()
    db.refresh(item)
    return _serialize_with_task(db, item)


@router.post("/api/mc/git-workflow/{item_id}/refresh-ci")
def refresh_ci_git_workflow(
    item_id: str,
    principal: Principal = Depends(require_human_git_workflow),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_human_enabled(principal)
    item = _get_item_or_404(db, item_id)
    if not item.owner_repo or not valid_owner_repo(item.owner_repo) or not (item.head_sha or item.pr_number):
        raise HTTPException(status_code=400, detail="owner_repo and a commit head_sha are required to check CI")

    head_sha = item.head_sha
    if not head_sha and item.pr_number:
        pr_info = _gh_caller()("GET", f"/repos/{item.owner_repo}/pulls/{item.pr_number}")
        if isinstance(pr_info, dict) and isinstance(pr_info.get("head"), dict):
            head_sha = pr_info["head"].get("sha")
    if not head_sha:
        raise HTTPException(status_code=400, detail="No commit SHA available to check CI")

    data = _gh_caller()("GET", f"/repos/{item.owner_repo}/commits/{head_sha}/check-runs")
    check_runs = data.get("check_runs") if isinstance(data, dict) else None
    runs = check_runs if isinstance(check_runs, list) else []
    total_count = data.get("total_count", len(runs)) if isinstance(data, dict) else 0

    fail_conclusions = ("failure", "timed_out", "cancelled", "action_required")
    if not runs or total_count == 0:
        ci_status = "pending"
    elif any(isinstance(r, dict) and r.get("conclusion") in fail_conclusions for r in runs):
        ci_status = "failed"
    elif any(isinstance(r, dict) and r.get("status") != "completed" for r in runs):
        ci_status = "running"
    else:
        ci_status = "passed"

    item.ci_status = ci_status
    if ci_status == "failed":
        item.status = "ci_failed"
    elif ci_status == "passed":
        item.status = "ci_passed"
    else:
        item.status = "ci_running"
    item.updated_at = utcnow()

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="git_workflow.ci_checked",
        target_type="git_work_item",
        target_id=item.id,
        summary=f"Checked CI for task work item: {ci_status}",
        metadata={"ci_status": ci_status},
    )
    # Deliberately NEVER change linked task status here — human review gate holds.
    db.commit()
    db.refresh(item)
    return _serialize_with_task(db, item)


@router.delete("/api/mc/git-workflow/{item_id}")
def delete_git_workflow(
    item_id: str,
    principal: Principal = Depends(require_human_git_workflow),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_human_enabled(principal)
    item = _get_item_or_404(db, item_id)

    wt_real = svc.contained_worktree_realpath(item.worktree_path)
    run_git = _git_runner()
    repo_root: Optional[str] = None

    if wt_real and os.path.isdir(wt_real):
        try:
            common = run_git(["rev-parse", "--git-common-dir"], cwd=wt_real)
            if common.returncode == 0 and common.stdout.strip():
                git_common_dir = os.path.realpath(os.path.join(wt_real, common.stdout.strip()))
                if os.path.basename(git_common_dir) == ".git":
                    repo_root = os.path.dirname(git_common_dir)
            cwd_for_remove = repo_root if (repo_root and os.path.isdir(repo_root)) else wt_real
            # Re-verify containment immediately before removal.
            verified_wt = svc.contained_worktree_realpath(item.worktree_path)
            if verified_wt == wt_real and os.path.basename(os.path.dirname(wt_real)) == ".mc-worktrees":
                try:
                    run_git(["worktree", "remove", "--force", wt_real], cwd=cwd_for_remove, timeout=60)
                except Exception:
                    pass
                if os.path.isdir(wt_real):
                    recheck = svc.contained_worktree_realpath(item.worktree_path)
                    if recheck and recheck == wt_real and os.path.basename(os.path.dirname(recheck)) == ".mc-worktrees":
                        shutil.rmtree(wt_real, ignore_errors=True)
        except Exception:
            pass

    if repo_root and os.path.isdir(repo_root) and svc.validate_mc_branch(item.branch_name):
        import re as _re

        if _re.fullmatch(r"mc/task-[A-Za-z0-9-]{12}", item.branch_name):
            try:
                run_git(["branch", "-D", item.branch_name], cwd=repo_root)
            except Exception:
                pass

    repo_name = item.repo_name
    branch_name = item.branch_name
    db.delete(item)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="git_workflow.deleted",
        target_type="git_work_item",
        target_id=item_id,
        summary=f"Deleted git work item for repo {repo_name} ({branch_name})",
        metadata={"repo_name": repo_name, "branch_name": branch_name},
    )
    db.commit()
    return {"deleted": True, "id": item_id}
