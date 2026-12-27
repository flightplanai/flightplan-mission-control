"""Opt-in external issue import connector (GitHub), disabled by default.

Full ``/api/mc/integrations/issues/...`` paths; mounted without router prefix by
``main.py``. Human user session required (``get_current_user``). Tokens are read
exclusively from server environment variables and never returned or audited.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Optional, Tuple

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import events, models, schemas
from ..audit import record_audit
from ..deps import get_current_user, get_db
from ..schemas_issues_sync import IssuesImportRequest, IssuesPreviewRequest
from ..serializers import serialize_task

logger = logging.getLogger("fmc.api.issues_sync")

router = APIRouter(tags=["issues_sync"])

GITHUB_API_BASE = "https://api.github.com"
GITHUB_WEB_BASE = "https://github.com"


def issues_sync_enabled() -> bool:
    """Server kill switch read dynamically at request time (default False)."""
    return os.environ.get("FMC_ISSUES_SYNC_ENABLED", "").strip().lower() in ("1", "true", "yes")


def _server_token() -> Optional[str]:
    token = (os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or "").strip()
    return token or None


def _http_get_issues(url: str, params: dict, headers: dict) -> tuple[int, Any]:
    """Module-level transport seam so tests can monkeypatch with zero network calls."""
    response = httpx.request(
        "GET",
        url,
        params=params,
        headers=headers,
        timeout=15.0,
        follow_redirects=False,
    )
    data: Any = None
    if response.status_code == 200:
        try:
            data = response.json()
        except ValueError:
            data = None
    return response.status_code, data


def _label_names(raw_labels: Any) -> List[str]:
    names: List[str] = []
    if isinstance(raw_labels, list):
        for item in raw_labels:
            if isinstance(item, dict):
                name = item.get("name")
                if isinstance(name, str) and name:
                    names.append(name)
            elif isinstance(item, str) and item:
                names.append(item)
    return names


def _priority_from_label_names(names: List[str]) -> str:
    lowered = [name.lower() for name in names]
    if any(("urgent" in n or "critical" in n or "p0" in n) for n in lowered):
        return "urgent"
    if any(("high" in n or "p1" in n) for n in lowered):
        return "high"
    if any(("low" in n or "p3" in n) for n in lowered):
        return "low"
    return "normal"


def _issue_to_task_fields(issue: dict, owner: str, repo: str) -> Optional[dict]:
    """Map a GitHub issue dict to safe task fields, or return None to skip it."""
    if not isinstance(issue, dict):
        return None
    # GitHub's /issues endpoint includes pull requests; never import PRs as tasks.
    if "pull_request" in issue:
        return None
    if issue.get("title") is None or issue.get("number") is None:
        return None
    try:
        issue_number = int(issue["number"])
    except (TypeError, ValueError):
        return None
    if issue_number <= 0:
        return None

    title = str(issue["title"])[:280] or f"Issue #{issue_number}"
    label_names = _label_names(issue.get("labels"))
    priority = _priority_from_label_names(label_names)
    marker = f"[external-ref:{owner}/{repo}#{issue_number}]"

    html_url = str(issue.get("html_url") or "")
    if html_url.startswith(f"{GITHUB_WEB_BASE}/"):
        safe_url = html_url
    else:
        safe_url = f"{GITHUB_WEB_BASE}/{owner}/{repo}/issues/{issue_number}"

    body_text = str(issue.get("body") or "")[:3500]
    if body_text:
        description = f"{body_text}\n\nSource issue: {safe_url}\n{marker}"
    else:
        description = f"Source issue: {safe_url}\n{marker}"

    return {
        "title": title,
        "priority": priority,
        "external_number": issue_number,
        "labels": label_names,
        "marker": marker,
        "description": description,
        "url": safe_url,
    }


def _marker_exists(db: Session, project_id: str, marker: str) -> bool:
    count = db.scalar(
        select(func.count())
        .select_from(models.Task)
        .where(models.Task.project_id == project_id, models.Task.description.contains(marker))
    )
    return bool(count and count > 0)


def _validate_targets(db: Session, project_id: str, assignee_agent_id: Optional[str]) -> models.Project:
    project = db.get(models.Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    if assignee_agent_id:
        agent = db.get(models.Agent, assignee_agent_id)
        if agent is None:
            raise HTTPException(status_code=404, detail="Agent not found")
    return project


def _fetch_and_map(
    payload: Any,
    db: Session,
    project_id: str,
) -> Tuple[int, List[Dict[str, Any]], List[Dict[str, Any]]]:
    token = _server_token()
    url = f"{GITHUB_API_BASE}/repos/{payload.owner}/{payload.repo}/issues"
    params: Dict[str, Any] = {"state": payload.state, "per_page": payload.limit}
    if payload.labels:
        params["labels"] = ",".join(payload.labels)
    headers: Dict[str, str] = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "flightplan-mission-control-oss",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"

    try:
        status_code, raw_json = _http_get_issues(url, params, headers)
    except HTTPException:
        raise
    except httpx.HTTPError as exc:
        logger.warning("Issue provider transport error (%s)", type(exc).__name__)
        raise HTTPException(status_code=502, detail="Issue provider request failed (network error)") from exc
    except Exception as exc:
        logger.warning("Issue provider unexpected error (%s)", type(exc).__name__)
        raise HTTPException(status_code=502, detail="Issue provider request failed") from exc

    if status_code != 200:
        raise HTTPException(
            status_code=502,
            detail=f"Issue provider request failed (HTTP {status_code})",
        )
    if not isinstance(raw_json, list):
        raise HTTPException(status_code=502, detail="Issue provider returned an unexpected response")

    candidates: List[Dict[str, Any]] = []
    proposed: List[Dict[str, Any]] = []
    seen_markers: set[str] = set()
    for item in raw_json:
        fields = _issue_to_task_fields(item, payload.owner, payload.repo)
        if fields is None:
            continue
        marker = fields["marker"]
        if marker in seen_markers:
            continue
        seen_markers.add(marker)
        already_exists = _marker_exists(db, project_id, marker)
        candidates.append({**fields, "already_exists": already_exists})
        proposed.append(
            {
                "external_number": fields["external_number"],
                "title": fields["title"],
                "priority": fields["priority"],
                "labels": fields["labels"],
                "already_exists": already_exists,
                "assignee_agent_id": payload.assignee_agent_id,
                "url": fields["url"],
                "marker": marker,
            }
        )
    return len(raw_json), candidates, proposed


@router.get("/api/mc/integrations/issues/status")
def issues_sync_status(user: models.User = Depends(get_current_user)) -> Dict[str, Any]:
    return {
        "enabled": issues_sync_enabled(),
        "token_configured": bool(os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")),
        "provider": "github",
        "host": "api.github.com",
        "dry_run_default": True,
    }


def _require_enabled_and_parse(body: Any, schema_cls: Any) -> Any:
    # Kill switch FIRST: disabled server policy returns 403 before any upstream work.
    if not issues_sync_enabled():
        raise HTTPException(
            status_code=403,
            detail="External issue sync is disabled (set FMC_ISSUES_SYNC_ENABLED=true to enable)",
        )
    try:
        return schema_cls.model_validate(body)
    except ValidationError as exc:
        parts = []
        for err in exc.errors()[:5]:
            loc = ".".join(str(p) for p in err.get("loc", ()))
            msg = str(err.get("msg", "Invalid value"))
            parts.append(f"{loc}: {msg}" if loc else msg)
        detail = "; ".join(parts) or "Invalid request body"
        raise HTTPException(status_code=422, detail=detail) from exc


@router.post("/api/mc/integrations/issues/preview")
def issues_sync_preview(
    body: Any = Body(default_factory=dict),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    payload: IssuesPreviewRequest = _require_enabled_and_parse(body, IssuesPreviewRequest)
    _validate_targets(db, payload.project_id, payload.assignee_agent_id)
    fetched, _candidates, proposed = _fetch_and_map(payload, db, payload.project_id)
    return {
        "dry_run": True,
        "fetched": fetched,
        "proposed": proposed,
        "created_count": 0,
        "skipped_count": sum(1 for p in proposed if p["already_exists"]),
    }


@router.post("/api/mc/integrations/issues/import")
def issues_sync_import(
    body: Any = Body(default_factory=dict),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    payload: IssuesImportRequest = _require_enabled_and_parse(body, IssuesImportRequest)
    project = _validate_targets(db, payload.project_id, payload.assignee_agent_id)
    fetched, candidates, proposed = _fetch_and_map(payload, db, project.id)
    skipped_count = sum(1 for p in proposed if p["already_exists"])

    if payload.dry_run:
        return {
            "dry_run": True,
            "fetched": fetched,
            "proposed": proposed,
            "created_count": 0,
            "skipped_count": skipped_count,
        }

    created_tasks: List[models.Task] = []
    for cand in candidates:
        if cand["already_exists"]:
            continue
        task = models.Task(
            project_id=project.id,
            title=cand["title"],
            description=cand["description"],
            status="queued",
            priority=cand["priority"],
            assignee_agent_id=payload.assignee_agent_id,
            created_by=f"user:{user.id}",
        )
        db.add(task)
        db.flush()
        created_tasks.append(task)

    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="issues.imported",
        target_type="project",
        target_id=project.id,
        summary=f"Imported {len(created_tasks)} external issues into '{project.name}'",
        metadata={
            "provider": "github",
            "owner": payload.owner,
            "repo": payload.repo,
            "created": len(created_tasks),
            "skipped": skipped_count,
        },
    )
    db.commit()

    for task in created_tasks:
        db.refresh(task)
        try:
            events.emit_task_updated(task)
        except Exception:
            logger.debug("emit_task_updated failed for imported task", exc_info=True)

    return {
        "dry_run": False,
        "fetched": fetched,
        "created_count": len(created_tasks),
        "skipped_count": skipped_count,
        "tasks": [
            schemas.TaskOut(**serialize_task(t)).model_dump(mode="json") for t in created_tasks
        ],
        "proposed": proposed,
    }
