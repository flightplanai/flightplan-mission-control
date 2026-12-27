"""Pydantic request models for queue auto-dispatch and atomic task claim."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field


class ClaimNextRequest(BaseModel):
    project_id: Optional[str] = None
    agent_id: Optional[str] = None


class DispatchRunRequest(BaseModel):
    project_id: Optional[str] = None
    limit: int = Field(default=20, ge=1, le=200)
