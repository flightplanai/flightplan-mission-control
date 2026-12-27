"""Pydantic schemas for spend budgets and hard-stop caps (W32)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .services_alerts import validate_webhook_url


def _clean_name(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("name must not be blank")
    return cleaned


def _clean_webhook_url(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    # Raises ValueError on invalid scheme, userinfo, metadata/link-local SSRF, etc.
    # FastAPI converts Pydantic ValueError errors into HTTP 422 responses.
    return validate_webhook_url(cleaned) or None


class BudgetCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    name: str = Field(min_length=1, max_length=200)
    scope_type: Literal["project", "agent"]
    scope_id: str = Field(min_length=1, max_length=36)
    daily_limit_usd: Optional[float] = Field(default=None, ge=0)
    monthly_limit_usd: Optional[float] = Field(default=None, ge=0)
    daily_token_limit: Optional[int] = Field(default=None, ge=0)
    monthly_token_limit: Optional[int] = Field(default=None, ge=0)
    action_on_exceed: Literal["pause", "review"] = "pause"
    alert_webhook_url: Optional[str] = Field(default=None, max_length=2000)
    notify_on_exceed: bool = True
    enabled: bool = True

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str) -> str:
        return _clean_name(value)

    @field_validator("scope_id")
    @classmethod
    def _strip_scope_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("scope_id must not be blank")
        return cleaned

    @field_validator("alert_webhook_url")
    @classmethod
    def _check_webhook_url(cls, value: Optional[str]) -> Optional[str]:
        return _clean_webhook_url(value)


class BudgetUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    daily_limit_usd: Optional[float] = Field(default=None, ge=0)
    monthly_limit_usd: Optional[float] = Field(default=None, ge=0)
    daily_token_limit: Optional[int] = Field(default=None, ge=0)
    monthly_token_limit: Optional[int] = Field(default=None, ge=0)
    action_on_exceed: Optional[Literal["pause", "review"]] = None
    alert_webhook_url: Optional[str] = Field(default=None, max_length=2000)
    notify_on_exceed: Optional[bool] = None
    enabled: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_name(value)

    @field_validator("alert_webhook_url")
    @classmethod
    def _check_webhook_url(cls, value: Optional[str]) -> Optional[str]:
        return _clean_webhook_url(value)


class TestWebhookRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dry_run: bool = True


class PolicyOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    scope_type: str
    scope_id: str
    scope_name: Optional[str] = None
    daily_limit_usd: Optional[float] = None
    monthly_limit_usd: Optional[float] = None
    daily_token_limit: Optional[int] = None
    monthly_token_limit: Optional[int] = None
    action_on_exceed: str
    alert_webhook_url: Optional[str] = None
    notify_on_exceed: bool
    last_alerted_at: Optional[datetime] = None
    enabled: bool
    created_at: datetime
    updated_at: datetime
    status: Dict[str, Any]
