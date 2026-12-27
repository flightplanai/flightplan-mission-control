"""SQLAlchemy model for sandboxed GitHub issue -> PR -> CI items (W34)."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base
from .models import UTCDateTime, new_id, utcnow


class GitWorkItem(Base):
    __tablename__ = "git_work_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    task_id: Mapped[str] = mapped_column(String(36), unique=True, index=True, nullable=False)
    project_id: Mapped[str] = mapped_column(String(36), index=True, nullable=False)
    repo_name: Mapped[str] = mapped_column(String(120), nullable=False)
    branch_name: Mapped[str] = mapped_column(String(160), nullable=False)
    base_branch: Mapped[str] = mapped_column(String(120), nullable=False, default="main")
    # Server-side internal path only — intentionally omitted from API serialization.
    worktree_path: Mapped[str] = mapped_column(String(1000), nullable=False, default="")
    head_sha: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    external_ref: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    owner_repo: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    pr_url: Mapped[Optional[str]] = mapped_column(String(1000), nullable=True)
    pr_number: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    ci_status: Mapped[str] = mapped_column(String(20), nullable=False, default="not_configured")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="prepared")
    last_output: Mapped[str] = mapped_column(Text, nullable=False, default="")
    error: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    created_by: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )
