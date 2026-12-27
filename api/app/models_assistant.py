"""ORM model for per-user self-hosted FlightPlan assistant connections.

``secret_value`` is stored in local SQLite ONLY and is never serialized in API
responses, audit events, logs or workspace exports.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base
from .models import UTCDateTime, utcnow


class AssistantConnection(Base):
    __tablename__ = "assistant_connections"

    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
        unique=True,
        index=True,
    )
    mode: Mapped[str] = mapped_column(String(32), nullable=False)
    provider: Mapped[str] = mapped_column(String(64), nullable=False, default="flightplan")
    base_url: Mapped[str] = mapped_column(String(500), nullable=False)
    model: Mapped[str] = mapped_column(String(200), nullable=False)
    # Stored locally for runtime upstream calls only. NEVER serialize or log.
    secret_value: Mapped[str] = mapped_column(String(2000), nullable=False)
    secret_last_four: Mapped[str] = mapped_column(String(4), nullable=False, default="")
    secret_prefix: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )
