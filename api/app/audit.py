"""Append-only audit trail helper."""

from __future__ import annotations

from typing import Any, Dict, Optional

from sqlalchemy.orm import Session

from . import models


def record_audit(
    db: Session,
    *,
    actor_type: str,
    actor_id: Optional[str],
    action: str,
    target_type: Optional[str] = None,
    target_id: Optional[str] = None,
    summary: str = "",
    metadata: Optional[Dict[str, Any]] = None,
) -> models.AuditEvent:
    """Stage an audit event in the current transaction.

    Callers are responsible for committing. Secrets must never be placed in
    ``metadata`` or ``summary``.
    """

    event = models.AuditEvent(
        action=action,
        actor_type=actor_type,
        actor_id=actor_id,
        target_type=target_type,
        target_id=target_id,
        summary=summary,
        event_metadata=metadata,
    )
    db.add(event)
    return event
