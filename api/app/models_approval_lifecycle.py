"""Side-table model for approval expiry and cancellation metadata (W2)."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base
from .models import UTCDateTime


class ApprovalLifecycle(Base):
    __tablename__ = "approval_lifecycle"

    approval_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("approvals.id", ondelete="CASCADE"), primary_key=True
    )
    expires_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True, index=True)
    cancelled_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    cancel_reason: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    expired_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
