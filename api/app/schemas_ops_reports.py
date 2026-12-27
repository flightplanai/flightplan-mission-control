"""Request schemas for operator reports & notification channels (W37)."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

ChannelKind = Literal["webhook", "slack", "discord", "ntfy", "telegram"]
EventSeverity = Literal["info", "warning", "critical", "high"]

ALLOWED_EVENTS = frozenset(
    {"*", "budget.exceeded", "operator.test", "task.failed", "task.review_needed"}
)
EVENT_OPTIONS = ("*", "budget.exceeded", "operator.test", "task.failed", "task.review_needed")


def _validate_events_value(events: list[str] | None) -> list[str] | None:
    if events is None:
        return None
    cleaned: list[str] = []
    for item in events:
        if not isinstance(item, str) or item not in ALLOWED_EVENTS:
            raise ValueError(f"Unsupported event '{item}'. Allowed: {', '.join(EVENT_OPTIONS)}")
        if item not in cleaned:
            cleaned.append(item)
    if not cleaned:
        raise ValueError("At least one event subscription is required")
    return cleaned


class ChannelCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    kind: ChannelKind
    url: Optional[str] = None
    chat_id: Optional[str] = None
    events: list[str] = Field(min_length=1)
    project_id: Optional[str] = None
    enabled: bool = True

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Channel name must not be blank")
        return cleaned

    @field_validator("events")
    @classmethod
    def _check_events(cls, value: list[str]) -> list[str]:
        cleaned = _validate_events_value(value)
        assert cleaned is not None
        return cleaned


class ChannelUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    url: Optional[str] = None
    chat_id: Optional[str] = None
    events: Optional[list[str]] = None
    project_id: Optional[str] = None
    enabled: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Channel name must not be blank")
        return cleaned

    @field_validator("events")
    @classmethod
    def _check_events(cls, value: Optional[list[str]]) -> Optional[list[str]]:
        return _validate_events_value(value)


class ChannelTestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dry_run: bool = True


class EmitEventRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event: str = Field(pattern=r"^[a-zA-Z0-9_.-]{1,64}$")
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(min_length=1, max_length=4000)
    severity: EventSeverity = "info"
    project_id: Optional[str] = None
    dry_run: bool = True
