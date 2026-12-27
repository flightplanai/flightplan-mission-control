"""Pydantic request/response schemas for pipelines."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field, field_validator


def _clean_name(value: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError("name must not be empty")
    cleaned = value.strip()
    if len(cleaned) > 200:
        raise ValueError("name must be at most 200 characters")
    return cleaned


class TemplateCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=4000)
    steps: List[Any] = Field(...)
    mode: str = Field(default="sequential", pattern="^(sequential|parallel)$")

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        return _clean_name(value)

    @field_validator("description")
    @classmethod
    def _clean_description(cls, value: Optional[str]) -> str:
        return value or ""


class TemplateUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    description: Optional[str] = Field(default=None, max_length=4000)
    steps: Optional[List[Any]] = None
    archived: Optional[bool] = None
    mode: Optional[str] = Field(default=None, pattern="^(sequential|parallel)$")

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_name(value)


class TemplateOut(BaseModel):
    id: str
    name: str
    description: str = ""
    steps: List[Dict[str, Any]] = Field(default_factory=list)
    mode: str = "sequential"
    archived: bool = False
    created_at: datetime
    updated_at: datetime


class TemplateListOut(BaseModel):
    items: List[TemplateOut]
    total: int


class RunCreate(BaseModel):
    template_id: str = Field(min_length=1, max_length=36)
    project_id: str = Field(min_length=1, max_length=36)
    assignee_agent_id: Optional[str] = Field(default=None, max_length=36)
    assignee_by_step: Optional[Dict[str, str]] = None


class ProgressOut(BaseModel):
    done_steps: int
    total_steps: int


class RunStepOut(BaseModel):
    id: str
    step_key: str
    title: str
    description: str = ""
    role_hint: str = ""
    position: int
    depends_on: List[str] = Field(default_factory=list)
    status: str
    task_id: Optional[str] = None
    task_status: Optional[str] = None
    task_assignee_agent_id: Optional[str] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None


class RunDetailOut(BaseModel):
    id: str
    template_id: str
    template_name: str
    project_id: str
    status: str
    created_at: datetime
    completed_at: Optional[datetime] = None
    progress: ProgressOut
    steps: List[RunStepOut]
    snapshot: Dict[str, Any]


class RunSummary(BaseModel):
    id: str
    template_id: str
    template_name: str
    project_id: str
    status: str
    progress: ProgressOut
    current_step_title: Optional[str] = None
    created_at: datetime
    completed_at: Optional[datetime] = None


class RunListOut(BaseModel):
    items: List[RunSummary]
    total: int
