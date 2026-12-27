"""Cross-feature task guards and project pause checks (lead-owned registry).

Budgets and similar policy slices register pure callbacks here instead of
editing shared task routers/services.
"""

from __future__ import annotations

import logging
from typing import Any, Callable, Dict, List, Optional

from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

# Guard: (db, project_id, assignee_agent_id) -> Optional[dict] overrides
# (supported override keys: ``status_value``, ``priority``) or raises HTTPException.
TaskCreateGuard = Callable[[Session, str, Optional[str]], Optional[Dict[str, Any]]]
# Pause check: (db, project_id) -> bool (True = do not auto-dispatch/claim in project)
ProjectPauseCheck = Callable[[Session, str], bool]

_TASK_CREATE_GUARDS: List[TaskCreateGuard] = []
_PROJECT_PAUSE_CHECKS: List[ProjectPauseCheck] = []


def register_task_create_guard(fn: TaskCreateGuard) -> None:
    if fn not in _TASK_CREATE_GUARDS:
        _TASK_CREATE_GUARDS.append(fn)


def register_project_pause_check(fn: ProjectPauseCheck) -> None:
    if fn not in _PROJECT_PAUSE_CHECKS:
        _PROJECT_PAUSE_CHECKS.append(fn)


def unregister_task_create_guard(fn: TaskCreateGuard) -> None:
    if fn in _TASK_CREATE_GUARDS:
        _TASK_CREATE_GUARDS.remove(fn)


def unregister_project_pause_check(fn: ProjectPauseCheck) -> None:
    if fn in _PROJECT_PAUSE_CHECKS:
        _PROJECT_PAUSE_CHECKS.remove(fn)


def reset_task_guards() -> None:
    """Clear registered guards (for unit test isolation)."""
    _TASK_CREATE_GUARDS.clear()
    _PROJECT_PAUSE_CHECKS.clear()


def run_task_create_guards(
    db: Session, project_id: str, assignee_agent_id: Optional[str] = None
) -> Dict[str, Any]:
    overrides: Dict[str, Any] = {}
    for guard in list(_TASK_CREATE_GUARDS):
        result = guard(db, project_id, assignee_agent_id)
        if result:
            overrides.update(result)
    return overrides


def is_project_paused(db: Session, project_id: str) -> bool:
    for check in list(_PROJECT_PAUSE_CHECKS):
        try:
            if check(db, project_id):
                return True
        except Exception as exc:  # noqa: BLE001 - never wedge all tasks on transient check error
            logger.warning("Project pause check failed: %s", exc)
    return False
