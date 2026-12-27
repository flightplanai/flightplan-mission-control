"""Spend budget policies and hard-stop caps (W32 — new table only)."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, Float, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base
from .models import UTCDateTime, new_id, utcnow


class BudgetPolicy(Base):
    __tablename__ = "budget_policies"
    __table_args__ = (UniqueConstraint("scope_type", "scope_id", name="uq_budget_scope"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    scope_type: Mapped[str] = mapped_column(String(16), nullable=False)
    scope_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    daily_limit_usd: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    monthly_limit_usd: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    daily_token_limit: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    monthly_token_limit: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    action_on_exceed: Mapped[str] = mapped_column(String(16), nullable=False, default="pause")
    alert_webhook_url: Mapped[Optional[str]] = mapped_column(String(2000), nullable=True)
    notify_on_exceed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    last_alerted_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime, nullable=False, default=utcnow, onupdate=utcnow
    )
