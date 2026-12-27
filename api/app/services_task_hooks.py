"""Cross-feature task status hooks (lead-owned; domains register functions)."""

from __future__ import annotations

from typing import Any, Callable, List

from sqlalchemy.orm import Session

_HOOKS: List[Callable[[Session, Any], None]] = []


def register_task_status_hook(fn: Callable[[Session, Any], None]) -> None:
    if fn not in _HOOKS:
        _HOOKS.append(fn)


def clear_task_status_hooks() -> None:
    _HOOKS.clear()


def notify_task_status_changed(db: Session, task: Any) -> None:
    # Ensure pipelines module imported and registers its hook when present.
    from . import services_task_hooks  # noqa: F401
    for fn in list(_HOOKS):
        fn(db, task)
