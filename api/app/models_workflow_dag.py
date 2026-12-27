"""SQLAlchemy model for Workflow DAG canvas layout and node conditions (W35)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List

from sqlalchemy import JSON, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base
from .models import UTCDateTime, new_id, utcnow


class WorkflowDagSpec(Base):
    __tablename__ = "workflow_dag_specs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    template_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("pipeline_templates.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    nodes_meta: Mapped[List[Dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )
