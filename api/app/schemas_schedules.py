"""Pydantic request/response schemas for schedules and standup (W14)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from . import schemas

SchedulePriority = Literal["low", "normal", "high", "urgent"]


def _clean_name(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("name must not be empty")
    return cleaned


class ScheduleCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    project_id: str = Field(min_length=1, max_length=36)
    prompt: str = Field(default="", max_length=50000)
    cron_expr: Optional[str] = Field(default=None, max_length=100)
    interval_minutes: Optional[int] = Field(default=None)
    timezone: str = Field(default="UTC", min_length=1, max_length=64)
    priority: SchedulePriority = "normal"
    assignee_agent_id: Optional[str] = Field(default=None, max_length=36)
    enabled: bool = True

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str) -> str:
        return _clean_name(value)

    @field_validator("cron_expr")
    @classmethod
    def _strip_cron(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("timezone")
    @classmethod
    def _strip_timezone(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("timezone must not be empty")
        return cleaned


class ScheduleUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    prompt: Optional[str] = Field(default=None, max_length=50000)
    cron_expr: Optional[str] = Field(default=None, max_length=100)
    interval_minutes: Optional[int] = Field(default=None)
    timezone: Optional[str] = Field(default=None, min_length=1, max_length=64)
    priority: Optional[SchedulePriority] = None
    assignee_agent_id: Optional[str] = Field(default=None, max_length=36)
    enabled: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_name(value)

    @field_validator("cron_expr")
    @classmethod
    def _strip_cron(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("timezone")
    @classmethod
    def _strip_timezone(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("timezone must not be empty")
        return cleaned


class ScheduleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    name: str
    prompt: str = ""
    assignee_agent_id: Optional[str] = None
    cron_expr: Optional[str] = None
    interval_minutes: Optional[int] = None
    timezone: str = "UTC"
    priority: str = "normal"
    enabled: bool = True
    next_run_at: Optional[datetime] = None
    last_run_at: Optional[datetime] = None
    last_task_id: Optional[str] = None
    created_at: datetime


class ScheduleListOut(BaseModel):
    items: list[ScheduleOut]
    total: int


class SchedulePreviewRequest(BaseModel):
    cron_expr: Optional[str] = Field(default=None, max_length=100)
    interval_minutes: Optional[int] = Field(default=None)
    timezone: str = Field(default="UTC", min_length=1, max_length=64)
    count: int = Field(default=5, ge=1, le=20)

    @field_validator("cron_expr")
    @classmethod
    def _strip_cron(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("timezone")
    @classmethod
    def _strip_timezone(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("timezone must not be empty")
        return cleaned


class SchedulePreviewOut(BaseModel):
    runs: list[str]


class ScheduleRunOut(BaseModel):
    schedule: ScheduleOut
    task: schemas.TaskOut


class StandupBriefingRequest(BaseModel):
    project_id: Optional[str] = Field(default=None, max_length=36)
    language: str = Field(default="English", min_length=1, max_length=80)

    @field_validator("project_id")
    @classmethod
    def _clean_project_id(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("language")
    @classmethod
    def _clean_language(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("language must not be empty")
        return cleaned


class StandupBriefingOut(BaseModel):
    briefing_markdown: str
    mode: Literal["model", "template"]
    digest: dict
