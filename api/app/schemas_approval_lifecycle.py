"""Pydantic schemas for approval lifecycle endpoints (W2)."""

from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field, model_validator


class ApprovalExpirySet(BaseModel):
    ttl_minutes: Optional[int] = Field(default=None, ge=1, le=43200)
    expires_at: Optional[datetime] = None

    @model_validator(mode="after")
    def _require_schedule(self) -> "ApprovalExpirySet":
        if self.ttl_minutes is None and self.expires_at is None:
            raise ValueError("Provide ttl_minutes or expires_at")
        return self


class ApprovalCancelRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=500)


class ApprovalLifecycleOut(BaseModel):
    id: str
    project_id: Optional[str] = None
    task_id: Optional[str] = None
    title: str
    description: str = ""
    requested_by: str
    status: str
    decided_by: Optional[str] = None
    decided_at: Optional[datetime] = None
    decision_note: Optional[str] = None
    created_at: datetime
    expires_at: Optional[datetime] = None
    cancelled_at: Optional[datetime] = None
    cancel_reason: str = ""
    expired_at: Optional[datetime] = None
    effective_status: str


class ApprovalLifecycleList(BaseModel):
    items: List[ApprovalLifecycleOut]
    total: int


class ApprovalSweepOut(BaseModel):
    expired_count: int
    auto_cancelled_count: int


class ApprovalLifecycleSummaryOut(BaseModel):
    pending: int
    expiring_soon: int
    expired: int
    cancelled: int
    approved: int
    rejected: int
    total: int
