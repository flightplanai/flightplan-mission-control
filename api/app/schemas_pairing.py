"""Pydantic request and response schemas for pairing and launch state."""

from __future__ import annotations

import json
from datetime import datetime
from typing import Annotated, Any, Dict, List, Optional

from pydantic import BaseModel, Field, field_validator

ScopeName = Annotated[str, Field(min_length=1, max_length=64)]


class EnrollmentCodeCreate(BaseModel):
    label: str = Field(default="", max_length=200)
    agent_id: Optional[str] = Field(default=None, max_length=64)
    name: Optional[str] = Field(default=None, max_length=200)
    scopes: Optional[List[ScopeName]] = Field(default=None, max_length=20)
    ttl_minutes: int = Field(default=30, ge=1, le=1440)
    project_ids: Optional[List[str]] = Field(default=None, max_length=50)

    @field_validator("label")
    @classmethod
    def _strip_label(cls, value: str) -> str:
        return value.strip()

    @field_validator("name", "agent_id")
    @classmethod
    def _strip_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("project_ids")
    @classmethod
    def _clean_project_ids(cls, value: Optional[List[str]]) -> Optional[List[str]]:
        if value is None:
            return None
        cleaned: List[str] = []
        for item in value:
            item = item.strip()
            if not item or len(item) > 36:
                raise ValueError("project_ids entries must be 1..36 characters")
            if item not in cleaned:
                cleaned.append(item)
        return cleaned


class EnrollmentCodeCreated(BaseModel):
    id: str
    code: str
    code_prefix: str
    label: str
    agent_id: Optional[str] = None
    scopes: List[str]
    expires_at: datetime
    created_at: datetime
    status: str


class EnrollmentCodeItem(BaseModel):
    id: str
    code_prefix: str
    label: str
    agent_id: Optional[str] = None
    scopes: List[str]
    expires_at: datetime
    claimed_at: Optional[datetime] = None
    revoked_at: Optional[datetime] = None
    created_at: datetime
    status: str


class EnrollmentCodeList(BaseModel):
    items: List[EnrollmentCodeItem]
    total: int


class EnrollmentClaimRequest(BaseModel):
    code: str = Field(min_length=8, max_length=200)
    name: Optional[str] = Field(default=None, max_length=200)

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class EnrollmentClaimResponse(BaseModel):
    token: str
    agent_id: str
    token_type: str = "bearer"
    # Bearer AgentTokens are non-expiring; the one-time code's TTL is not a token TTL.
    expires_at: Optional[datetime] = None


class LaunchStateOut(BaseModel):
    step: int
    state: Dict[str, Any]
    completed: bool
    updated_at: Optional[datetime] = None


class LaunchStateUpdate(BaseModel):
    step: int = Field(ge=1, le=4)
    state: Dict[str, Any]
    completed: bool = False

    @field_validator("state")
    @classmethod
    def _validate_state_size(cls, value: Dict[str, Any]) -> Dict[str, Any]:
        if len(value) > 20:
            raise ValueError("state may contain at most 20 top-level keys")
        try:
            encoded = json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        except (TypeError, ValueError) as exc:
            raise ValueError("state must be JSON-serializable") from exc
        if len(encoded) > 16 * 1024:
            raise ValueError("state must be 16KB or smaller")
        return value
